"""Fluxos que alteram dados, contra a BD real e com o get_conn() verdadeiro.

psycopg.connect é trocado por uma ligação que nunca faz COMMIT: em vez disso
verifica logo as restrições diferidas, como o COMMIT faria. No fim de cada teste
tudo é revertido. O OpenRouteService é simulado (20 min e 10 km por troço, que
com o fator 0,7 dão 14 min).
"""
from datetime import date, datetime, timedelta
from zoneinfo import ZoneInfo

import bcrypt
import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient

from app import db
from app.main import app
from app.routers import auth, ocorrencias, voltas_execucao
from app.services import permissoes_visitas, voltas_comum

LISBOA = ZoneInfo("Europe/Lisbon")
DIA = date.today() + timedelta(days=60)
HOJE_MAIS_61 = DIA + timedelta(days=1)


class _LigacaoDeTeste:
    def __init__(self, conn):
        self._conn = conn

    def __enter__(self):
        return self

    def __exit__(self, *_erro):
        return False

    def __getattr__(self, nome):
        return getattr(self._conn, nome)

    def commit(self):
        self._conn.execute("SET CONSTRAINTS ALL IMMEDIATE")
        self._conn.execute("SET CONSTRAINTS ALL DEFERRED")


def _rota(pontos):
    n = len(pontos) - 1
    return {"distancia_km": 10.0 * n, "duracao_min": 20.0 * n, "geometria": [list(p) for p in pontos],
            "trocos": [{"distancia_km": 10.0, "duracao_min": 20.0}] * n}


@pytest.fixture
def api(conn, monkeypatch):
    # Coordenador com palavra-passe conhecida, criado só para este teste.
    monkeypatch.setenv("JWT_SECRET", "segredo-de-teste-com-mais-de-32-bytes")
    monkeypatch.setattr(db.psycopg, "connect", lambda *_a, **_k: _LigacaoDeTeste(conn))
    monkeypatch.setattr(voltas_comum, "calcular_rota", _rota)
    conn.execute(
        """
        INSERT INTO utilizador (email, nome, password_hash, perfil, vista_geral)
        VALUES ('coordenacao@teste.invalid', 'Coordenação de Teste', %s, 'COORDENADOR', true)
        """,
        (bcrypt.hashpw(b"certa", bcrypt.gensalt(4)).decode(),),
    )
    cliente = TestClient(app, base_url="http://testserver/api/v1/")
    token = cliente.post("auth/login", json={"email": "coordenacao@teste.invalid", "password": "certa"}).json()
    cliente.headers["Authorization"] = f"Bearer {token['access_token']}"
    return cliente


@pytest.fixture
def utentes(conn):
    """Três utentes ativos, em locais diferentes com coordenadas."""
    linhas = conn.execute("""
        SELECT DISTINCT ON (u.local_id) u.id, u.nome, u.local_id FROM utente u JOIN local l ON l.id = u.local_id
        WHERE u.estado = 'ATIVO' AND l.geom IS NOT NULL ORDER BY u.local_id, u.id LIMIT 3
    """).fetchall()
    assert len(linhas) == 3
    return linhas


def _criar(api, utentes, *, dia=DIA, partida="09:30", equipa=1, viatura=1):
    resposta = api.post("voltas", json={
        "data": dia.isoformat(), "equipa_id": equipa, "viatura_id": viatura,
        "utente_ids": [u["id"] for u in utentes], "hora_partida": partida,
    })
    assert resposta.status_code == 201, resposta.text
    return resposta.json()["id"]


def _confirmar(api, volta_id):
    resposta = api.put(f"voltas/{volta_id}/confirmar")
    assert resposta.status_code == 200, resposta.text
    return resposta.json()


def _horas(ficha):
    return [
        datetime.fromisoformat(v["inicio_previsto"]).astimezone(LISBOA).strftime("%H:%M")
        for p in ficha["paragens"] for v in p["visitas"] if v["visita_estado"] != "CANCELADA"
    ]


def _visitas(ficha):
    return [v for p in ficha["paragens"] for v in p["visitas"]]


def _auditoria(conn, entidade, entidade_id):
    return conn.execute(
        "SELECT operacao::text AS operacao, valores_anteriores AS antes, valores_novos AS depois, utilizador_id "
        "FROM auditoria WHERE entidade = %s AND entidade_id = %s ORDER BY id", (entidade, str(entidade_id)),
    ).fetchall()


# --- Criar, confirmar e conflitos ---------------------------------------------

def test_utente_ocupado_da_409_com_nome_horas_e_volta(api, utentes):
    primeira = _criar(api, utentes[:1])
    resposta = api.post("voltas", json={
        "data": DIA.isoformat(), "equipa_id": 2, "viatura_id": 2,
        "utente_ids": [utentes[0]["id"]], "hora_partida": "09:35",
    })
    assert resposta.status_code == 409
    detalhe = resposta.json()["detail"]
    assert utentes[0]["nome"] in detalhe and "09:44" in detalhe and f"Volta #{primeira}" in detalhe


def test_utente_inativo_nao_entra_numa_volta_nem_deixa_confirmar(api, conn, utentes):
    volta_id = _criar(api, utentes)
    conn.execute("UPDATE utente SET estado = 'INATIVO' WHERE id = %s", (utentes[1]["id"],))
    assert utentes[1]["nome"] in api.put(f"voltas/{volta_id}/confirmar").json()["detail"]
    resposta = api.post("voltas", json={
        "data": HOJE_MAIS_61.isoformat(), "equipa_id": 1, "viatura_id": 1, "utente_ids": [utentes[1]["id"]],
    })
    assert resposta.status_code == 409 and utentes[1]["nome"] in resposta.json()["detail"]


# --- Cancelar a volta ---------------------------------------------------------

def test_cancelar_volta_cancela_visitas_e_liberta_os_utentes(api, conn, utentes):
    volta_id = _criar(api, utentes)
    _confirmar(api, volta_id)
    assert api.put(f"voltas/{volta_id}/cancelar", json={"motivo": "  "}).status_code == 400

    ficha = api.put(f"voltas/{volta_id}/cancelar", json={"motivo": "Viatura avariada"}).json()
    assert ficha["estado"] == "CANCELADA" and ficha["motivo_cancelamento"] == "Viatura avariada"
    assert {v["visita_estado"] for v in _visitas(ficha)} == {"CANCELADA"}
    assert _auditoria(conn, "volta", volta_id)[-1]["depois"] == {"estado": "CANCELADA"}

    _confirmar(api, _criar(api, utentes))  # mesma hora, equipa, viatura e utentes
    assert api.put(f"voltas/{volta_id}/cancelar", json={"motivo": "Outra vez"}).status_code == 409


def test_nao_cancela_volta_com_visitas_feitas(api, conn, utentes):
    volta_id = _criar(api, utentes)
    ficha = _confirmar(api, volta_id)
    conn.execute("UPDATE visita SET estado = 'EM_CURSO', inicio_real = inicio_previsto WHERE id = %s",
                 (_visitas(ficha)[0]["visita_id"],))
    resposta = api.put(f"voltas/{volta_id}/cancelar", json={"motivo": "Teste"})
    assert resposta.status_code == 409 and "visitas feitas" in resposta.json()["detail"]


# --- Reagendar ----------------------------------------------------------------

def _reagendar(api, volta_id, *, dia=DIA, partida="09:30", equipa=1, viatura=1):
    return api.put(f"voltas/{volta_id}/reagendar", json={
        "data": dia.isoformat(), "hora_partida": partida, "equipa_id": equipa, "viatura_id": viatura,
    })


def test_reagendar_volta_confirmada_muda_tudo_e_mantem_os_intervalos(api, conn, utentes):
    volta_id = _criar(api, utentes)
    antes = _confirmar(api, volta_id)
    assert _horas(antes) == ["09:44", "10:28", "11:12"]

    resposta = _reagendar(api, volta_id, dia=HOJE_MAIS_61, partida="10:00", equipa=2, viatura=2)
    assert resposta.status_code == 200, resposta.text
    ficha = resposta.json()
    assert (ficha["estado"], ficha["data"], ficha["equipa_id"], ficha["viatura_id"]) == (
        "CONFIRMADA", HOJE_MAIS_61.isoformat(), 2, 2)
    assert _horas(ficha) == ["10:14", "10:58", "11:42"]
    assert ficha["distancia_estimada_km"] == antes["distancia_estimada_km"]
    escala = {l["profissional_id"] for l in conn.execute(
        "SELECT profissional_id FROM volta_profissional WHERE volta_id = %s", (volta_id,)).fetchall()}
    membros = {l["profissional_id"] for l in conn.execute(
        "SELECT profissional_id FROM equipa_membro WHERE equipa_id = 2 AND valido_ate IS NULL").fetchall()}
    assert escala == membros
    assert set(_auditoria(conn, "volta", volta_id)[-1]["depois"]) == {
        "data", "partida_prevista", "regresso_previsto", "equipa_id", "viatura_id"}


def test_reagendar_explica_porque_recusa(api, utentes):
    ocupada = _criar(api, utentes[:1], dia=HOJE_MAIS_61)
    _confirmar(api, ocupada)
    volta_id = _criar(api, utentes[1:])
    _confirmar(api, volta_id)

    resposta = _reagendar(api, volta_id, dia=HOJE_MAIS_61)
    assert resposta.status_code == 409 and f"Volta #{ocupada}" in resposta.json()["detail"]
    resposta = _reagendar(api, volta_id, partida="15:00")
    assert resposta.status_code == 400 and "hora-limite" in resposta.json()["detail"]
    resposta = _reagendar(api, volta_id, dia=date.today() - timedelta(days=2))
    assert resposta.status_code == 400 and "a partir de hoje" in resposta.json()["detail"]


def test_reagendar_ve_visitas_do_utente_noutras_voltas_mas_nao_as_suas(api, utentes):
    volta_id = _criar(api, utentes)
    outra = _criar(api, utentes[:1], dia=HOJE_MAIS_61, equipa=2, viatura=2)
    assert _reagendar(api, volta_id, partida="09:40").status_code == 200  # sobrepõe-se só a si própria
    resposta = _reagendar(api, volta_id, dia=HOJE_MAIS_61)
    assert resposta.status_code == 409 and f"Volta #{outra}" in resposta.json()["detail"]


def test_nao_reagenda_volta_que_ja_saiu(api, conn, utentes):
    volta_id = _criar(api, utentes)
    _confirmar(api, volta_id)
    conn.execute("UPDATE volta SET estado = 'EM_CURSO', partida_real = partida_prevista WHERE id = %s", (volta_id,))
    assert _reagendar(api, volta_id, partida="10:00").status_code == 409


# --- Retirar uma visita -------------------------------------------------------

def test_retirar_nao_muda_as_visitas_anteriores(api, conn, utentes):
    volta_id = _criar(api, utentes)
    ficha = _confirmar(api, volta_id)
    # Primeira visita acertada à mão para mais tarde do que a rota pedia.
    conn.execute(
        "UPDATE visita SET inicio_previsto = inicio_previsto + interval '10 min', "
        "fim_previsto = fim_previsto + interval '10 min' WHERE id = %s", (_visitas(ficha)[0]["visita_id"],))
    depois = api.post(f"voltas/{volta_id}/visitas/{_visitas(ficha)[1]['visita_id']}/retirar").json()
    assert _horas(depois) == ["09:54", "10:38"]  # 09:54 + 30 min + 14 min de viagem
    depois = api.post(f"voltas/{volta_id}/visitas/{_visitas(depois)[1]['visita_id']}/retirar").json()
    assert _horas(depois) == ["09:54"]


# --- Coordenadas e rota -------------------------------------------------------

def test_coordenadas_novas_recalculam_so_as_voltas_por_fazer(api, conn, utentes, monkeypatch):
    por_fazer = _criar(api, utentes)
    concluida = _criar(api, utentes, dia=HOJE_MAIS_61)
    conn.execute("SET session_replication_role = replica")
    conn.execute("UPDATE volta SET estado = 'CONCLUIDA', confirmada_por = 1, confirmada_em = now() WHERE id = %s",
                 (concluida,))
    conn.execute("SET session_replication_role = DEFAULT")
    antes = api.get(f"voltas/{por_fazer}").json()

    monkeypatch.setattr(voltas_comum, "calcular_rota", lambda pontos: {
        **_rota(pontos), "distancia_km": 99.0,
        "trocos": [{"distancia_km": 24.75, "duracao_min": 60.0}] * (len(pontos) - 1)})
    resposta = api.put(f"utentes/{utentes[1]['id']}/coordenadas", json={"lat": 38.2, "lng": -7.7})
    assert resposta.status_code == 200, resposta.text

    depois = api.get(f"voltas/{por_fazer}").json()
    assert float(depois["distancia_estimada_km"]) == 99.0
    assert _horas(depois) == _horas(antes)  # as horas das visitas não mudam sozinhas
    # Última visita acaba às 11:42; a nova viagem até Beja demora 42 min.
    assert datetime.fromisoformat(depois["regresso_previsto"]).astimezone(LISBOA).strftime("%H:%M") == "12:24"
    assert float(api.get(f"voltas/{concluida}").json()["distancia_estimada_km"]) == 40.0
    coordenadas = conn.execute(
        "SELECT ST_Y(geom_planeada::geometry) AS lat FROM paragem WHERE volta_id = %s AND local_id = %s",
        (por_fazer, utentes[1]["local_id"])).fetchone()
    assert coordenadas["lat"] == pytest.approx(38.2)


def test_coordenadas_sem_ors_apagam_a_rota_antiga(api, utentes, monkeypatch):
    volta_id = _criar(api, utentes)

    def indisponivel(_pontos):
        raise voltas_comum.RotaIndisponivel("sem quota")

    monkeypatch.setattr(voltas_comum, "calcular_rota", indisponivel)
    assert api.put(f"utentes/{utentes[0]['id']}/coordenadas", json={"lat": 38.2, "lng": -7.7}).status_code == 200
    ficha = api.get(f"voltas/{volta_id}").json()
    assert ficha["distancia_estimada_km"] is None and ficha["percurso"] is None


# --- Inativar utente ----------------------------------------------------------

def test_inativar_com_visitas_marcadas_pede_confirmacao(api, conn, utentes):
    com_outros = _criar(api, utentes)
    _confirmar(api, com_outros)
    sozinho = _criar(api, utentes[:1], dia=HOJE_MAIS_61)
    _confirmar(api, sozinho)
    utente_id = utentes[0]["id"]

    marcadas = api.get(f"utentes/{utente_id}/visitas-marcadas").json()
    novas = {m["volta_id"]: m["unica_da_volta"] for m in marcadas}
    assert novas[com_outros] is False and novas[sozinho] is True

    resposta = api.put(f"utentes/{utente_id}/inativar", json={"motivo": "Alta"})
    assert resposta.status_code == 409 and "visita(s) marcada(s)" in resposta.json()["detail"]
    assert api.get(f"utentes/{utente_id}").json()["estado"] == "ATIVO"

    resposta = api.put(f"utentes/{utente_id}/inativar", json={"motivo": "Alta", "cancelar_visitas": True})
    assert resposta.status_code == 200 and resposta.json()["estado"] == "INATIVO"
    assert api.get(f"utentes/{utente_id}/visitas-marcadas").json() == []
    assert api.get(f"voltas/{com_outros}").json()["estado"] == "CONFIRMADA"
    assert api.get(f"voltas/{sozinho}").json()["estado"] == "CANCELADA"


# --- Gravações que a BD só recusa no COMMIT -----------------------------------

def test_lugares_da_viatura_abaixo_da_tripulacao_nao_diz_que_gravou(api, conn, utentes):
    _confirmar(api, _criar(api, utentes))
    viatura = next(v for v in api.get("viaturas").json() if v["id"] == 1)
    corpo = {k: v for k, v in viatura.items() if k != "id"} | {"lugares": 1}
    resposta = api.put("viaturas/1", json=corpo)
    assert resposta.status_code == 400
    assert "lotação" in resposta.json()["detail"]


# --- Mensagens de erro --------------------------------------------------------

@pytest.mark.parametrize("corpo, codigo, texto", [
    ({"codigo_postal": "7800"}, 400, "7800-123"),
    ({"morada": "x" * 500}, 400, "demasiado longo"),
    ({"concelho_id": 99999}, 409, "não existe"),
    ({"concelho_id": 10**12}, 400, "limites"),
    ({"morada": "Rua\x00"}, 400, "caracteres"),
    ({"tipo": "CASTELO"}, 400, "inválido"),
    ({"lat": "abc", "lng": 1}, 422, "número inválido"),
])
def test_erros_da_bd_e_de_validacao_em_portugues(api, corpo, codigo, texto):
    base = {"tipo": "DOMICILIO", "morada": "Rua de Teste", "localidade": "Beja", "concelho_id": 1}
    resposta = api.post("locais", json=base | corpo)
    assert resposta.status_code == codigo, resposta.text
    detalhe = resposta.json()["detail"]
    assert texto in (detalhe if isinstance(detalhe, str) else detalhe[0]["msg"])


# --- Ficha do utente e trilho de auditoria ------------------------------------

def test_ficha_nova_tem_referenciacao_e_regista_quem_altera_e_quem_abre(api, conn):
    novo = api.post("utentes", json={
        "numero_utente": "999888777", "nome": "Utente de Teste", "genero": "FEMININO",
        "data_nascimento": "1950-01-01", "local_id": conn.execute("SELECT min(id) AS id FROM local").fetchone()["id"],
    })
    assert novo.status_code == 201, novo.text
    ficha = novo.json()
    assert ficha["data_referenciacao"] == date.today().isoformat() and ficha["data_admissao"] is None

    url = f"utentes/{ficha['utente_id']}"
    api.put(url, json={"nome": "Nome Corrigido", "contacto_telefonico": None})
    api.put(url, json={"nome": "Nome Corrigido", "contacto_telefonico": None})  # sem mudanças: não regista
    api.get(url)
    api.get(url)  # seguida: conta como a mesma consulta
    registos = _auditoria(conn, "utente", ficha["utente_id"])
    assert [r["operacao"] for r in registos] == ["INSERT", "UPDATE", "CONSULTA"]
    assert registos[1]["antes"] == {"nome": "Utente de Teste"}
    assert registos[1]["depois"] == {"nome": "Nome Corrigido"}
    assert all(r["utilizador_id"] for r in registos)


# --- Ocorrências --------------------------------------------------------------

def test_corrigir_ocorrencia_guarda_as_versoes_anteriores(api, utentes, monkeypatch):
    # Quem pode registar tem testes próprios (test_permissoes_visitas.py).
    monkeypatch.setattr(ocorrencias, "exigir_execucao_volta", lambda *_a, **_k: None)
    volta_id = _criar(api, utentes)
    _confirmar(api, volta_id)
    tipo = next(t for t in api.get("ocorrencias/tipos").json() if t["codigo"] == "ATRASO")
    primeira = api.post("ocorrencias", json={
        "volta_id": volta_id, "tipo_ocorrencia_id": tipo["id"], "visibilidade": tipo["visibilidade_padrao"],
        "texto": "Atraso no transito", "minutos_atraso": 10,
    })
    assert primeira.status_code == 201, primeira.text
    primeira = primeira.json()["id"]

    url = f"ocorrencias/{primeira}/corrigir"
    assert api.post(url, json={"texto": "Atraso no transito", "minutos_atraso": 10}).status_code == 400
    segunda = api.post(url, json={"texto": "Atraso no trânsito", "minutos_atraso": 15})
    assert segunda.status_code == 201, segunda.text
    assert api.post(url, json={"texto": "Outra", "minutos_atraso": 5}).status_code == 409  # já corrigida
    api.post(f"ocorrencias/{segunda.json()['id']}/corrigir", json={"texto": "Obras na EN260", "minutos_atraso": 15})

    lista = api.get(f"ocorrencias?volta_id={volta_id}").json()
    assert [o["texto"] for o in lista] == ["Obras na EN260"]
    assert [(v["texto"], v["minutos_atraso"]) for v in lista[0]["versoes_anteriores"]] == [
        ("Atraso no trânsito", 15), ("Atraso no transito", 10)]


# --- Sessão -------------------------------------------------------------------

def test_login_bloqueia_ao_fim_de_varias_tentativas_e_desbloqueia_sozinho(api, conn):
    def entrar(password):
        return api.post("auth/login", json={"email": "Coordenacao@teste.invalid", "password": password})

    for _ in range(auth.MAX_TENTATIVAS):
        assert entrar("errada").status_code == 401
    resposta = entrar("certa")
    assert resposta.status_code == 429 and "5 minutos" in resposta.json()["detail"]

    conn.execute("UPDATE utilizador SET bloqueado_ate = now() - interval '1 second' "
                 "WHERE email = 'coordenacao@teste.invalid'")
    assert entrar("certa").status_code == 200
    conta = conn.execute("SELECT tentativas_falhadas, bloqueado_ate, ultimo_acesso_em FROM utilizador "
                         "WHERE email = 'coordenacao@teste.invalid'").fetchone()
    assert conta["tentativas_falhadas"] == 0 and conta["bloqueado_ate"] is None and conta["ultimo_acesso_em"]


def test_renovar_a_sessao_devolve_um_token_que_funciona(api):
    novo = api.post("auth/renovar").json()["access_token"]
    assert api.get("auth/me", headers={"Authorization": f"Bearer {novo}"}).json()["nome"] == "Coordenação de Teste"
    assert api.post("auth/renovar", headers={"Authorization": "Bearer invalido"}).status_code == 401


@pytest.fixture
def execucao(monkeypatch):
    # Como em produção: os perfis ainda não restringem quem regista horas.
    monkeypatch.setattr(voltas_execucao, "exigir_execucao_visita", lambda conn, _u, visita_id, **k: _exigir_estado(conn, visita_id))
    monkeypatch.setattr(voltas_execucao, "exigir_execucao_volta", lambda *_a, **_k: None)


def _exigir_estado(conn, visita_id):
    permite = conn.execute(
        f"""SELECT ({permissoes_visitas.ESTADO_HORARIOS_SQL}) AS sim FROM visita vis
            JOIN paragem pa ON pa.id = vis.paragem_id JOIN volta v ON v.id = pa.volta_id WHERE vis.id = %s""",
        (visita_id,),
    ).fetchone()["sim"]
    if not permite:
        raise HTTPException(409, "O estado da visita ou da volta não permite este registo.")


def _registar(api, url, **horas):
    previsao = api.put(url, json=horas)
    assert previsao.status_code == 200, previsao.text
    return api.put(url, json={**horas, "confirmar": True, "token_previsao": previsao.json()["token_previsao"]})


def _iso(hora, dia=DIA):
    return datetime.combine(dia, datetime.strptime(hora, "%H:%M").time(), tzinfo=LISBOA).isoformat()


def test_comecar_a_primeira_visita_poe_a_volta_em_curso(api, utentes, execucao):
    volta_id = _criar(api, utentes)
    ficha = _confirmar(api, volta_id)
    assert ficha["estado"] == "CONFIRMADA"
    visita = _visitas(ficha)[0]["visita_id"]

    ficha = _registar(api, f"voltas/{volta_id}/visitas/{visita}/horarios-reais", inicio_real=_iso("09:50")).json()
    assert (ficha["estado"], ficha["partida_real"]) == ("EM_CURSO", None)
    assert _visitas(ficha)[0]["visita_estado"] == "EM_CURSO"


def test_corrigir_horas_de_uma_visita_concluida(api, conn, utentes, execucao):
    volta_id = _criar(api, utentes)
    ficha = _confirmar(api, volta_id)
    ids = [v["visita_id"] for v in _visitas(ficha)]
    previsto = _horas(ficha)
    url = f"voltas/{volta_id}/visitas/{ids[0]}/horarios-reais"

    # Fim enganado, 1 h depois: as seguintes atrasam. Ao corrigir, voltam ao plano.
    _registar(api, url, inicio_real=_iso("09:44"), fim_real=_iso("11:14"))
    assert _horas(api.get(f"voltas/{volta_id}").json()) != previsto
    resposta = _registar(api, url, inicio_real=_iso("09:44"), fim_real=_iso("10:14"))
    assert resposta.status_code == 200, resposta.text
    assert _horas(resposta.json()) == previsto
    assert _visitas(resposta.json())[0]["visita_estado"] == "CONCLUIDA"
    assert len(_auditoria(conn, "visita", ids[0])) == 2

    # Com a visita seguinte já começada, o fim não a pode ultrapassar e os
    # horários seguintes ficam como estão.
    _registar(api, f"voltas/{volta_id}/visitas/{ids[1]}/horarios-reais", inicio_real=_iso("10:40"))
    antes = _horas(api.get(f"voltas/{volta_id}").json())
    recusa = api.put(url, json={"fim_real": _iso("10:45")})
    assert recusa.status_code == 400 and "10:40" in recusa.json()["detail"]
    assert _horas(_registar(api, url, fim_real=_iso("10:20")).json()) == antes

    # Depois de a volta fechar, já não se corrige.
    for visita in ids[1:]:
        api.put(f"voltas/{volta_id}/visitas/{visita}/cancelar", json={"motivo": "Teste"})
    assert api.put(f"voltas/{volta_id}/concluir").status_code == 200
    assert api.put(url, json={"fim_real": _iso("10:10")}).status_code == 409


def _cancelar(api, volta_id, visita_id):
    resposta = api.put(f"voltas/{volta_id}/visitas/{visita_id}/cancelar", json={"motivo": "Teste"})
    assert resposta.status_code == 200, resposta.text
    return resposta.json()


def _regresso(ficha):
    return datetime.fromisoformat(ficha["regresso_previsto"]).astimezone(LISBOA).strftime("%H:%M")


def test_cancelar_visita_refaz_as_seguintes_o_regresso_e_a_rota(api, utentes):
    volta_id = _criar(api, utentes)  # 14 min por troço, 30 min por visita
    ficha = _confirmar(api, volta_id)
    ids = [v["visita_id"] for v in _visitas(ficha)]
    assert (_horas(ficha), _regresso(ficha), ficha["distancia_estimada_km"]) == (["09:44", "10:28", "11:12"], "11:56", 40)

    ficha = _cancelar(api, volta_id, ids[1])
    assert (_horas(ficha), _regresso(ficha)) == (["09:44", "10:28"], "11:12")
    assert (ficha["distancia_estimada_km"], ficha["tempo_deslocacao_estimado_min"]) == (30, 42)
    # A visita cancelada continua na ficha, mas a paragem já não conta na rota.
    assert _visitas(ficha)[1]["visita_estado"] == "CANCELADA"
    assert ficha["paragens"][1]["distancia_desde_anterior_km"] is None


def test_cancelar_o_que_falta_deixa_o_regresso_a_seguir_a_visita_feita(api, utentes, execucao):
    volta_id = _criar(api, utentes)
    ids = [v["visita_id"] for v in _visitas(_confirmar(api, volta_id))]
    url = f"voltas/{volta_id}/visitas/{ids[0]}/horarios-reais"
    _registar(api, url, inicio_real=_iso("09:44"), fim_real=_iso("10:44"))
    _cancelar(api, volta_id, ids[1])
    assert _regresso(_cancelar(api, volta_id, ids[2])) == "10:58"


def test_cancelar_visita_ja_comecada_nao_mexe_nos_horarios(api, utentes, execucao):
    volta_id = _criar(api, utentes)
    ficha = _confirmar(api, volta_id)
    ids = [v["visita_id"] for v in _visitas(ficha)]
    _registar(api, f"voltas/{volta_id}/visitas/{ids[0]}/horarios-reais", inicio_real=_iso("09:44"))
    depois = _cancelar(api, volta_id, ids[0])
    assert (_horas(depois), _regresso(depois)) == (_horas(ficha)[1:], _regresso(ficha))
    assert depois["distancia_estimada_km"] == ficha["distancia_estimada_km"]


def test_cancelar_sem_ors_avanca_a_duracao_da_visita(api, utentes, monkeypatch):
    volta_id = _criar(api, utentes)
    ids = [v["visita_id"] for v in _visitas(_confirmar(api, volta_id))]

    def falhar(_pontos):
        raise voltas_comum.RotaIndisponivel("teste")

    monkeypatch.setattr(voltas_comum, "calcular_rota", falhar)
    ficha = _cancelar(api, volta_id, ids[1])
    assert (_horas(ficha), _regresso(ficha)) == (["09:44", "10:42"], "11:26")


def test_cancelar_todas_num_rascunho_continua_a_ser_possivel(api, utentes):
    volta_id = _criar(api, utentes[:1])
    visita = _visitas(api.get(f"voltas/{volta_id}").json())[0]["visita_id"]
    assert _visitas(_cancelar(api, volta_id, visita))[0]["visita_estado"] == "CANCELADA"


def test_horas_reais_contam_com_a_viagem_nos_dois_sentidos(api, utentes, execucao):
    # Viagem estimada de 14 min, mínimo aceite 9.
    volta_id = _criar(api, utentes)
    ids = [v["visita_id"] for v in _visitas(_confirmar(api, volta_id))]
    primeira = f"voltas/{volta_id}/visitas/{ids[0]}/horarios-reais"
    _registar(api, primeira, inicio_real=_iso("09:46"), fim_real=_iso("10:16"))
    ficha = _registar(api, f"voltas/{volta_id}/visitas/{ids[1]}/horarios-reais", inicio_real=_iso("10:33")).json()
    hora = lambda iso: datetime.fromisoformat(iso).astimezone(LISBOA).strftime("%H:%M")  # noqa: E731
    assert hora(_visitas(ficha)[0]["fim_real_maximo"]) == "10:24"
    assert hora(ficha["partida_real_maxima"]) == "09:37"

    recusa = api.put(primeira, json={"fim_real": _iso("10:30")})
    assert recusa.status_code == 400 and "10:24" in recusa.json()["detail"]
    assert _registar(api, primeira, fim_real=_iso("10:20")).status_code == 200
    saida = f"voltas/{volta_id}/horarios-reais"
    assert api.put(saida, json={"partida_real": _iso("09:45")}).status_code == 400
    assert _registar(api, saida, partida_real=_iso("09:30")).status_code == 200
