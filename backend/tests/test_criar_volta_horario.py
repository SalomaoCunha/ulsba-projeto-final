"""Regressão: o regresso previsto de uma volta nova tem de refletir a
duração real das visitas planeadas (partida + nº de visitas x 30 min), não
um fim de dia fixo (16:00) desligado do que está realmente agendado — ver
voltas.criar(). Um fim de dia fixo tanto deixava uma folga enganosa depois
da última visita (poucas visitas, paragens próximas) como escondia voltas
onde a sequência de visitas já ultrapassava o fim do dia.
"""
from datetime import date, datetime, time
from zoneinfo import ZoneInfo

import pytest
from fastapi import HTTPException

from app.routers import voltas
from app.services import voltas_comum
from app.schemas import HorarioVisitaCriar, VoltaCriar, VoltaHorariosPrever

LISBOA = ZoneInfo("Europe/Lisbon")
DIA = date(2026, 12, 9)


def _dt_lisboa(hora: int, minuto: int) -> datetime:
    return datetime.combine(DIA, time(hora, minuto), tzinfo=LISBOA)


class Cursor:
    def __init__(self, value=None):
        self.value = value
        self.rowcount = 1

    def fetchone(self):
        return self.value

    def fetchall(self):
        return self.value or []


class ConnFicticia:
    """Só o suficiente para exercitar voltas.criar(): utentes com local_id
    distintos (uma paragem cada), sem parâmetro de hora-limite configurado
    (usa o padrão 16:00), e ids incrementais para volta/paragem.
    """

    def __init__(self, *, utentes):
        self.queries = []
        self.utentes = utentes
        self._proximo_id = 1000

    def execute(self, query, params=None):
        texto = " ".join(query.split()).upper()
        self.queries.append((texto, params))

        if texto.startswith("SELECT ESTADO FROM VIATURA"):
            return Cursor({"estado": "OPERACIONAL"})
        if texto.startswith("SELECT 1 FROM VIATURA_BLOQUEIO"):
            return Cursor(None)
        if texto.startswith("SELECT ID, NOME, ESTADO::TEXT AS ESTADO, LOCAL_ID FROM UTENTE"):
            return Cursor(self.utentes)
        if texto.startswith("SELECT VALOR FROM PARAMETRO_SISTEMA"):
            return Cursor(None)
        if texto.startswith("INSERT INTO VOLTA ("):
            self._proximo_id += 1
            return Cursor({"id": self._proximo_id})
        if texto.startswith("INSERT INTO PARAGEM"):
            self._proximo_id += 1
            return Cursor({"id": self._proximo_id})
        return Cursor()


def test_regresso_previsto_reflete_numero_de_visitas_nao_fim_de_dia_fixo():
    # 4 utentes em locais distintos (como a Volta #34 reportada: Castro Verde,
    # Mértola, etc.) — 4 visitas x 30 min = 2h, a partir das 09:30.
    utentes = [{"id": i, "local_id": i} for i in range(1, 5)]
    conn = ConnFicticia(utentes=utentes)

    resultado = voltas.criar(
        VoltaCriar(data=DIA, equipa_id=1, viatura_id=1, utente_ids=[1, 2, 3, 4]),
        conn=conn,
        utilizador={"id": 7},
    )
    assert resultado["id"] is not None

    insert_volta = next(params for texto, params in conn.queries if texto.startswith("INSERT INTO VOLTA ("))
    partida, regresso = insert_volta[3], insert_volta[4]

    assert partida == _dt_lisboa(9, 30)
    # 4 visitas x 30 min, não um fim de dia fixo às 16:00.
    assert regresso == _dt_lisboa(11, 30)


def test_regresso_previsto_acompanha_poucas_visitas_sem_folga_fixa():
    # Só 1 visita: antes, "regresso previsto" ficava sempre às 16:00
    # independentemente disto, dando a entender 6h30 de deslocação por uma
    # única paragem.
    conn = ConnFicticia(utentes=[{"id": 1, "local_id": 1}])

    voltas.criar(
        VoltaCriar(data=DIA, equipa_id=1, viatura_id=1, utente_ids=[1]),
        conn=conn,
        utilizador={"id": 7},
    )

    insert_volta = next(params for texto, params in conn.queries if texto.startswith("INSERT INTO VOLTA ("))
    assert insert_volta[4] == _dt_lisboa(10, 0)


def test_criar_volta_rejeita_lista_de_utentes_vazia():
    conn = ConnFicticia(utentes=[])
    with pytest.raises(HTTPException) as exc:
        voltas.criar(
            VoltaCriar(data=DIA, equipa_id=1, viatura_id=1, utente_ids=[]),
            conn=conn,
            utilizador={"id": 7},
        )
    assert exc.value.status_code == 400


def test_criar_volta_continua_a_recusar_visitas_que_ultrapassam_hora_limite():
    # 16 visitas x 30 min = 8h a partir das 09:30 -> terminaria às 17:30,
    # depois do limite padrão de 16:00 — continua bloqueado na criação.
    utentes = [{"id": i, "local_id": i} for i in range(1, 17)]
    conn = ConnFicticia(utentes=utentes)

    with pytest.raises(HTTPException) as exc:
        voltas.criar(
            VoltaCriar(data=DIA, equipa_id=1, viatura_id=1, utente_ids=list(range(1, 17))),
            conn=conn,
            utilizador={"id": 7},
        )
    assert exc.value.status_code == 400
    assert not any(texto.startswith("INSERT INTO VOLTA (") for texto, _ in conn.queries)


# --- Deslocações por estrada (OpenRouteService) ------------------------------
# Feedback da Prof. Teresa: a duração prevista da volta tem de contar com o
# tempo de deslocação, não só com as visitas encadeadas.

from app.services.horarios_volta import planear_horarios_volta  # noqa: E402
from app.services.rotas_ors import RotaIndisponivel  # noqa: E402


class ConnComLocais(ConnFicticia):
    """Acrescenta a base e as coordenadas dos locais, e um fator configurável."""

    def __init__(self, *, utentes, locais, fator=None):
        super().__init__(utentes=utentes)
        self.locais = locais
        self.fator = fator

    def execute(self, query, params=None):
        texto = " ".join(query.split()).upper()
        if texto.startswith("SELECT ID, TIPO::TEXT AS TIPO"):
            self.queries.append((texto, params))
            return Cursor(self.locais)
        if "FATOR_TEMPO_VIAGEM" in texto:
            self.queries.append((texto, params))
            return Cursor({"valor": self.fator} if self.fator is not None else None)
        return super().execute(query, params)


LOCAIS = [
    {"id": 1, "tipo": "DOMICILIO", "lat": 37.944, "lng": -7.597},
    {"id": 2, "tipo": "LAR", "lat": 37.65, "lng": -7.66},
    {"id": 28, "tipo": "BASE", "lat": 38.016, "lng": -7.872},
]


def _rota(*trocos):
    # trocos = [(km, min ORS), ...]
    return {
        "distancia_km": round(sum(km for km, _ in trocos), 2),
        "duracao_min": sum(m for _, m in trocos),
        "trocos": [{"distancia_km": km, "duracao_min": m} for km, m in trocos],
        "geometria": [],
    }


def _insert(conn, prefixo):
    return [params for texto, params in conn.queries if texto.startswith(prefixo)]


def test_horarios_incluem_deslocacao_com_fator(monkeypatch):
    # Base -> Serpa (33 min ORS) -> Mértola (40) -> Base (50); fator 0,7.
    pontos_enviados = []

    def rota_falsa(pontos):
        pontos_enviados.extend(pontos)
        return _rota((29.95, 33.0), (30.0, 40.0), (55.0, 50.0))

    monkeypatch.setattr(voltas_comum, "calcular_rota", rota_falsa)
    conn = ConnComLocais(utentes=[{"id": 1, "local_id": 1}, {"id": 2, "local_id": 2}], locais=LOCAIS)

    voltas.criar(VoltaCriar(data=DIA, equipa_id=1, viatura_id=1, utente_ids=[1, 2]), conn=conn, utilizador={"id": 7})

    # Rota parte e regressa à base, pela ordem das paragens.
    assert pontos_enviados == [(38.016, -7.872), (37.944, -7.597), (37.65, -7.66), (38.016, -7.872)]

    volta = _insert(conn, "INSERT INTO VOLTA (")[0]
    # 09:30 + 23 (33x0,7) + 30 visita + 28 (40x0,7) + 30 visita + 35 (50x0,7) = 11:56
    assert volta[4] == _dt_lisboa(11, 56)
    assert volta[6:9] == (114.95, "ENCAMINHAMENTO_EXTERNO", 86)  # 23 + 28 + 35

    visitas = _insert(conn, "INSERT INTO VISITA")
    assert (visitas[0][3], visitas[0][4]) == (_dt_lisboa(9, 53), _dt_lisboa(10, 23))
    assert (visitas[1][3], visitas[1][4]) == (_dt_lisboa(10, 51), _dt_lisboa(11, 21))

    paragens = _insert(conn, "INSERT INTO PARAGEM")
    assert [p[3] for p in paragens] == [29.95, 30.0]


def test_fator_configurado_em_parametro_sistema(monkeypatch):
    monkeypatch.setattr(voltas_comum, "calcular_rota", lambda pontos: _rota((30.0, 30.0), (30.0, 30.0)))
    conn = ConnComLocais(utentes=[{"id": 1, "local_id": 1}], locais=LOCAIS, fator="1")

    voltas.criar(VoltaCriar(data=DIA, equipa_id=1, viatura_id=1, utente_ids=[1]), conn=conn, utilizador={"id": 7})

    volta = _insert(conn, "INSERT INTO VOLTA (")[0]
    assert volta[4] == _dt_lisboa(11, 0)  # 09:30 + 30 + 30 + 30, sem correção
    assert volta[8] == 60


def test_ors_indisponivel_cria_volta_sem_deslocacao(monkeypatch):
    def rota_falha(pontos):
        raise RotaIndisponivel("teste")

    monkeypatch.setattr(voltas_comum, "calcular_rota", rota_falha)
    conn = ConnComLocais(utentes=[{"id": 1, "local_id": 1}], locais=LOCAIS)

    voltas.criar(VoltaCriar(data=DIA, equipa_id=1, viatura_id=1, utente_ids=[1]), conn=conn, utilizador={"id": 7})

    volta = _insert(conn, "INSERT INTO VOLTA (")[0]
    assert volta[4] == _dt_lisboa(10, 0)
    assert volta[6:] == (None, None, None, None)  # distância, método e percurso juntos


def test_local_sem_coordenadas_nao_chama_ors(monkeypatch):
    chamadas = []
    monkeypatch.setattr(voltas_comum, "calcular_rota", lambda pontos: chamadas.append(pontos))
    sem_coords = [l for l in LOCAIS if l["id"] != 2]
    conn = ConnComLocais(utentes=[{"id": 1, "local_id": 1}, {"id": 2, "local_id": 2}], locais=sem_coords)

    voltas.criar(VoltaCriar(data=DIA, equipa_id=1, viatura_id=1, utente_ids=[1, 2]), conn=conn, utilizador={"id": 7})

    assert chamadas == []
    assert _insert(conn, "INSERT INTO VOLTA (")[0][4] == _dt_lisboa(10, 30)


def test_deslocacao_conta_para_a_hora_limite(monkeypatch):
    # 10 visitas (5h) cabem sozinhas antes das 16:00 (acabam às 14:30), mas
    # com 2h de deslocação já não.
    utentes = [{"id": i, "local_id": 1} for i in range(1, 11)]
    monkeypatch.setattr(voltas_comum, "calcular_rota", lambda pontos: _rota((60.0, 90.0), (60.0, 90.0)))
    conn = ConnComLocais(utentes=utentes, locais=LOCAIS)

    with pytest.raises(HTTPException) as exc:
        voltas.criar(VoltaCriar(data=DIA, equipa_id=1, viatura_id=1, utente_ids=list(range(1, 11))), conn=conn, utilizador={"id": 7})
    assert exc.value.status_code == 400
    assert "126 min de deslocação" in exc.value.detail  # 63 + 63
    assert not _insert(conn, "INSERT INTO VOLTA (")


def test_planear_horarios_visitas_no_mesmo_local_sem_deslocacao_entre_elas():
    horarios, regresso = planear_horarios_volta(
        partida=_dt_lisboa(9, 30), visitas_por_paragem=[2, 1],
        duracao_visita_min=30, tempos_viagem_min=[10, 15, 20],
    )
    assert horarios == [
        [(_dt_lisboa(9, 40), _dt_lisboa(10, 10)), (_dt_lisboa(10, 10), _dt_lisboa(10, 40))],
        [(_dt_lisboa(10, 55), _dt_lisboa(11, 25))],
    ]
    assert regresso == _dt_lisboa(11, 45)


def test_planear_horarios_exige_um_tempo_por_troco():
    with pytest.raises(ValueError):
        planear_horarios_volta(partida=_dt_lisboa(9, 30), visitas_por_paragem=[1], duracao_visita_min=30, tempos_viagem_min=[10])


def test_prever_horarios_inclui_deslocacoes_e_hora_de_partida_editavel(monkeypatch):
    monkeypatch.setattr(
        voltas_comum,
        "calcular_rota",
        lambda pontos: _rota((29.95, 33.0), (30.0, 40.0), (55.0, 50.0)),
    )
    conn = ConnComLocais(utentes=[{"id": 1, "local_id": 1}, {"id": 2, "local_id": 2}], locais=LOCAIS)

    resultado = voltas.prever_horarios(
        VoltaHorariosPrever(data=DIA, hora_partida=time(10, 0), utente_ids=[1, 2]),
        conn=conn,
    )

    assert resultado["tempos_viagem_min"] == [23, 28, 35]
    assert [(h["utente_id"], h["inicio"], h["fim"]) for h in resultado["horarios_visitas"]] == [
        (1, time(10, 23), time(10, 53)),
        (2, time(11, 21), time(11, 51)),
    ]
    assert resultado["regresso_previsto"] == time(12, 26)


def test_criar_volta_guarda_horarios_editados_e_valida_deslocacao(monkeypatch):
    monkeypatch.setattr(
        voltas_comum,
        "calcular_rota",
        lambda pontos: _rota((29.95, 33.0), (30.0, 40.0), (55.0, 50.0)),
    )
    conn = ConnComLocais(utentes=[{"id": 1, "local_id": 1}, {"id": 2, "local_id": 2}], locais=LOCAIS)
    dados = VoltaCriar(
        data=DIA,
        equipa_id=1,
        viatura_id=1,
        utente_ids=[1, 2],
        hora_partida=time(10, 0),
        horarios_visitas=[
            HorarioVisitaCriar(utente_id=1, inicio=time(10, 23), fim=time(10, 53)),
            HorarioVisitaCriar(utente_id=2, inicio=time(11, 21), fim=time(11, 51)),
        ],
    )

    voltas.criar(dados, conn=conn, utilizador={"id": 7})

    volta = _insert(conn, "INSERT INTO VOLTA (")[0]
    assert volta[3:5] == (_dt_lisboa(10, 0), _dt_lisboa(12, 26))
    visitas = _insert(conn, "INSERT INTO VISITA")
    assert [(v[3], v[4]) for v in visitas] == [
        (_dt_lisboa(10, 23), _dt_lisboa(10, 53)),
        (_dt_lisboa(11, 21), _dt_lisboa(11, 51)),
    ]


def test_criar_volta_rejeita_horario_sem_tempo_de_deslocacao(monkeypatch):
    monkeypatch.setattr(
        voltas_comum,
        "calcular_rota",
        lambda pontos: _rota((29.95, 33.0), (30.0, 40.0), (55.0, 50.0)),
    )
    conn = ConnComLocais(utentes=[{"id": 1, "local_id": 1}], locais=LOCAIS)
    dados = VoltaCriar(
        data=DIA,
        equipa_id=1,
        viatura_id=1,
        utente_ids=[1],
        hora_partida=time(10, 0),
        horarios_visitas=[HorarioVisitaCriar(utente_id=1, inicio=time(10, 0), fim=time(10, 30))],
    )

    with pytest.raises(HTTPException, match="tempo mínimo de deslocação"):
        voltas.criar(dados, conn=conn, utilizador={"id": 7})


# --- validação dos utentes (comum ao prever e ao criar) ---------------------

def _criar(conn, utente_ids):
    return voltas.criar(
        VoltaCriar(data=DIA, equipa_id=1, viatura_id=1, utente_ids=utente_ids),
        conn=conn,
        utilizador={"id": 7},
    )


def test_criar_volta_rejeita_utentes_duplicados():
    conn = ConnFicticia(utentes=[{"id": 1, "local_id": 1}])

    with pytest.raises(HTTPException, match="duplicados") as exc:
        _criar(conn, [1, 1])

    assert exc.value.status_code == 400
    assert _insert(conn, "INSERT INTO VOLTA (") == []


def test_criar_volta_rejeita_utente_inexistente_em_vez_de_o_ignorar():
    # Antes, o utente 99 era ignorado em silêncio e a volta era criada só com
    # o utente 1 — o 99 ficava por visitar sem ninguém saber.
    conn = ConnFicticia(utentes=[{"id": 1, "local_id": 1}])

    with pytest.raises(HTTPException) as exc:
        _criar(conn, [1, 99])

    assert exc.value.status_code == 400
    assert exc.value.detail == "Utentes inexistentes: 99."
    assert _insert(conn, "INSERT INTO VOLTA (") == []


def test_criar_volta_rejeita_utente_sem_local():
    conn = ConnFicticia(utentes=[{"id": 1, "local_id": 1}, {"id": 2, "local_id": None}])

    with pytest.raises(HTTPException) as exc:
        _criar(conn, [1, 2])

    assert exc.value.status_code == 400
    assert exc.value.detail == "Utentes sem local associado: 2."
    assert _insert(conn, "INSERT INTO VOLTA (") == []


def test_mensagem_junta_inexistentes_e_sem_local():
    conn = ConnFicticia(utentes=[{"id": 2, "local_id": None}])

    with pytest.raises(HTTPException) as exc:
        _criar(conn, [98, 2, 99])

    assert exc.value.detail == "Utentes inexistentes: 98, 99. Utentes sem local associado: 2."


def test_prever_horarios_rejeita_os_mesmos_utentes_que_o_criar():
    conn = ConnFicticia(utentes=[{"id": 1, "local_id": 1}])

    with pytest.raises(HTTPException) as exc:
        voltas.prever_horarios(VoltaHorariosPrever(data=DIA, utente_ids=[1, 99]), conn=conn)

    assert exc.value.status_code == 400
    assert exc.value.detail == "Utentes inexistentes: 99."


def test_prever_horarios_rejeita_lista_vazia_com_400():
    # Antes dava 422 (Field(min_length=1)) e o criar 400; agora são iguais.
    conn = ConnFicticia(utentes=[])

    with pytest.raises(HTTPException) as exc:
        voltas.prever_horarios(VoltaHorariosPrever(data=DIA, utente_ids=[]), conn=conn)

    assert exc.value.status_code == 400


def test_prever_horarios_sem_rota_degrada_como_o_criar(monkeypatch):
    # ORS indisponível: em vez de 503 (que bloqueava a criação no frontend),
    # devolve os horários seguidos sem deslocação e os campos da rota a None.
    def rota_falha(pontos):
        raise RotaIndisponivel("teste")

    monkeypatch.setattr(voltas_comum, "calcular_rota", rota_falha)
    conn = ConnComLocais(utentes=[{"id": 1, "local_id": 1}, {"id": 2, "local_id": 2}], locais=LOCAIS)

    resultado = voltas.prever_horarios(VoltaHorariosPrever(data=DIA, utente_ids=[1, 2]), conn=conn)

    assert resultado["distancia_km"] is None
    assert resultado["geometria"] is None
    assert resultado["tempos_viagem_min"] is None
    assert [(h["utente_id"], h["inicio"], h["fim"]) for h in resultado["horarios_visitas"]] == [
        (1, time(9, 30), time(10, 0)),
        (2, time(10, 0), time(10, 30)),
    ]
    assert resultado["regresso_previsto"] == time(10, 30)


def test_criar_reutiliza_a_rota_do_prever_sem_novo_pedido_ao_ors(monkeypatch):
    # Com a cache de rotas, o criar valida os horários editados com os mesmos
    # tempos que o prever mostrou, sem segunda chamada ao ORS.
    from app.services import rotas_ors

    pedidos = []

    class _Resposta:
        status_code = 200

        @staticmethod
        def json():
            segmento = {"distance": 10000.0, "duration": 1200.0}
            return {"features": [{
                "properties": {"summary": {"distance": 30000.0, "duration": 3600.0},
                               "segments": [segmento] * 3},
                "geometry": {"coordinates": [[-7.87, 38.01], [-7.6, 37.9]]},
            }]}

    def post_falso(url, json, headers, timeout):
        pedidos.append(json)
        return _Resposta()

    monkeypatch.setenv("ORS_API_KEY", "chave-teste")
    monkeypatch.setattr(rotas_ors.httpx, "post", post_falso)
    conn = ConnComLocais(utentes=[{"id": 1, "local_id": 1}, {"id": 2, "local_id": 2}], locais=LOCAIS)

    previsao = voltas.prever_horarios(VoltaHorariosPrever(data=DIA, utente_ids=[1, 2]), conn=conn)
    voltas.criar(
        VoltaCriar(
            data=DIA, equipa_id=1, viatura_id=1, utente_ids=[1, 2],
            horarios_visitas=[
                HorarioVisitaCriar(utente_id=h["utente_id"], inicio=h["inicio"], fim=h["fim"])
                for h in previsao["horarios_visitas"]
            ],
        ),
        conn=conn,
        utilizador={"id": 7},
    )

    assert len(pedidos) == 1


# --- limites de duração das visitas editadas ---------------------------------

def _rota_um_utente(pontos):
    return _rota((29.95, 33.0), (30.0, 40.0))


def _criar_com_horario(conn, inicio, fim):
    return voltas.criar(
        VoltaCriar(
            data=DIA, equipa_id=1, viatura_id=1, utente_ids=[1], hora_partida=time(10, 0),
            horarios_visitas=[HorarioVisitaCriar(utente_id=1, inicio=inicio, fim=fim)],
        ),
        conn=conn,
        utilizador={"id": 7},
    )


@pytest.mark.parametrize("fim", [time(10, 30), time(14, 0)])  # 5 min e 3h35
def test_criar_rejeita_visita_editada_fora_dos_limites_de_duracao(monkeypatch, fim):
    monkeypatch.setattr(voltas_comum, "calcular_rota", _rota_um_utente)
    conn = ConnComLocais(utentes=[{"id": 1, "local_id": 1}], locais=LOCAIS)

    with pytest.raises(HTTPException, match="entre 10 e 180 min") as exc:
        _criar_com_horario(conn, time(10, 25), fim)

    assert exc.value.status_code == 400
    assert _insert(conn, "INSERT INTO VOLTA (") == []


@pytest.mark.parametrize("fim", [time(10, 35), time(13, 25)])  # 10 min e 3h, os limites
def test_criar_aceita_visita_editada_nos_limites(monkeypatch, fim):
    monkeypatch.setattr(voltas_comum, "calcular_rota", _rota_um_utente)
    conn = ConnComLocais(utentes=[{"id": 1, "local_id": 1}], locais=LOCAIS)

    _criar_com_horario(conn, time(10, 25), fim)

    assert len(_insert(conn, "INSERT INTO VOLTA (")) == 1


class ConnComLimites(ConnComLocais):
    def __init__(self, *, minimo, maximo, **kwargs):
        super().__init__(**kwargs)
        self.limites = {"DURACAO_VISITA_MINIMA_MIN": minimo, "DURACAO_VISITA_MAXIMA_MIN": maximo}

    def execute(self, query, params=None):
        if params and isinstance(params[0], str) and params[0] in self.limites:
            return Cursor({"valor": self.limites[params[0]]})
        return super().execute(query, params)


def test_limites_de_duracao_vem_do_parametro_sistema(monkeypatch):
    monkeypatch.setattr(voltas_comum, "calcular_rota", _rota_um_utente)
    conn = ConnComLimites(minimo="20", maximo="60", utentes=[{"id": 1, "local_id": 1}], locais=LOCAIS)

    resultado = voltas.prever_horarios(VoltaHorariosPrever(data=DIA, utente_ids=[1]), conn=conn)
    assert (resultado["duracao_visita_min"], resultado["duracao_visita_max"]) == (20, 60)

    with pytest.raises(HTTPException, match="entre 20 e 60 min"):
        _criar_com_horario(conn, time(10, 25), time(10, 40))  # 15 min


def test_limites_incoerentes_caem_para_os_padroes():
    conn = ConnComLimites(minimo="90", maximo="30", utentes=[], locais=LOCAIS)
    assert voltas_comum.obter_limites_duracao_visita(conn) == (10, 180)


# --- percurso guardado na volta (geometria por estrada) ----------------------

def test_percurso_wkt_troca_para_lng_lat():
    # Beja: lat 38.016, lng -7.872. A rota (e o Leaflet) usam [lat, lng]; o
    # PostGIS usa x=lng, y=lat.
    rota = {"geometria": [[38.016, -7.872], [37.944, -7.597]]}
    assert voltas_comum.percurso_wkt(rota) == "SRID=4326;LINESTRING(-7.872 38.016, -7.597 37.944)"


def test_percurso_wkt_sem_rota_ou_com_menos_de_dois_pontos():
    assert voltas_comum.percurso_wkt(None) is None
    assert voltas_comum.percurso_wkt({"geometria": [[38.016, -7.872]]}) is None


def test_percurso_de_geojson_volta_a_lat_lng():
    texto = '{"type":"LineString","coordinates":[[-7.872,38.016],[-7.597,37.944]]}'
    assert voltas_comum.percurso_de_geojson(texto) == [[38.016, -7.872], [37.944, -7.597]]
    assert voltas_comum.percurso_de_geojson(None) is None


def test_criar_grava_o_percurso_da_rota(monkeypatch):
    def rota_com_geometria(pontos):
        rota = _rota((29.95, 33.0), (30.0, 40.0))
        rota["geometria"] = [[38.016, -7.872], [37.944, -7.597], [38.016, -7.872]]
        return rota

    monkeypatch.setattr(voltas_comum, "calcular_rota", rota_com_geometria)
    conn = ConnComLocais(utentes=[{"id": 1, "local_id": 1}], locais=LOCAIS)

    voltas.criar(VoltaCriar(data=DIA, equipa_id=1, viatura_id=1, utente_ids=[1]), conn=conn, utilizador={"id": 7})

    volta = _insert(conn, "INSERT INTO VOLTA (")[0]
    assert volta[-1] == "SRID=4326;LINESTRING(-7.872 38.016, -7.597 37.944, -7.872 38.016)"
