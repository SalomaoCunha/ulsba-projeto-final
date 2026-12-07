"""Retirar visitas de uma volta para ajustar o regresso a Beja.

A visita retirada volta a PENDENTE (fica por agendar) e as seguintes avançam
o tempo libertado: a duração da visita e, se a paragem ficar vazia, a
deslocação poupada (por estrada, com o fator de correção).
"""
from datetime import date, datetime, time, timedelta
from zoneinfo import ZoneInfo

import pytest
from fastapi import HTTPException

from app.routers import voltas
from app.services.horarios_volta import VisitaAgendaItem, ajustar_por_retirada_visita

LISBOA = ZoneInfo("Europe/Lisbon")
DIA = date(2027, 1, 2)
UTILIZADOR = {"id": 3, "perfil": "COORDENADOR", "vista_geral": True}


def h(hora, minuto=0):
    return datetime.combine(DIA, time(hora, minuto), tzinfo=LISBOA)


# --- função pura -------------------------------------------------------------

def _item(vid, ordem, ini, fim, estado="PLANEADA", inicio_real=None):
    return VisitaAgendaItem(visita_id=vid, paragem_ordem=ordem, estado=estado,
                            inicio_previsto=ini, fim_previsto=fim, inicio_real=inicio_real)


def test_seguintes_avancam_duracao_e_deslocacao_poupada():
    visitas = [
        _item(1, 1, h(10), h(10, 30)),
        _item(2, 2, h(11), h(11, 30)),   # retirada
        _item(3, 3, h(12), h(12, 30)),
    ]
    ajustadas, libertado = ajustar_por_retirada_visita(visitas=visitas, visita_id=2, poupanca_deslocacao_min=20)
    assert libertado == timedelta(minutes=50)
    assert [(v.visita_id, v.inicio_previsto, v.fim_previsto) for v in ajustadas] == [(3, h(11, 10), h(11, 40))]


def test_anteriores_e_ja_iniciadas_mantem_horario():
    visitas = [
        _item(1, 1, h(10), h(10, 30)),
        _item(2, 2, h(11), h(11, 30)),   # retirada
        _item(3, 3, h(12), h(12, 30), estado="EM_CURSO", inicio_real=h(12)),
        _item(4, 3, h(12, 30), h(13)),
    ]
    ajustadas, libertado = ajustar_por_retirada_visita(visitas=visitas, visita_id=2)
    assert libertado == timedelta(minutes=30)
    assert [v.visita_id for v in ajustadas] == [4]


def test_poupanca_negativa_e_ignorada():
    visitas = [_item(1, 1, h(10), h(10, 30)), _item(2, 2, h(11), h(11, 30))]
    _, libertado = ajustar_por_retirada_visita(visitas=visitas, visita_id=1, poupanca_deslocacao_min=-5)
    assert libertado == timedelta(minutes=30)


# --- endpoint ----------------------------------------------------------------

class Cursor:
    def __init__(self, valor=None):
        self.valor = valor

    def fetchone(self):
        return self.valor[0] if isinstance(self.valor, list) else self.valor

    def fetchall(self):
        return self.valor if isinstance(self.valor, list) else []


def _linha(vid, ordem, paragem_id, ini, fim, estado="PLANEADA", lat=37.9, lng=-7.6, inicio_real=None):
    return {"id": vid, "estado": estado, "inicio_previsto": ini, "fim_previsto": fim,
            "inicio_real": inicio_real, "fim_real": None, "paragem_id": paragem_id,
            "ordem": ordem, "local_id": paragem_id, "lat": lat, "lng": lng}


class Conn:
    def __init__(self, linhas, *, estado="CONFIRMADA", metodo="ENCAMINHAMENTO_EXTERNO", regresso=h(13, 30)):
        self.volta = {"id": 10, "estado": estado, "regresso_previsto": regresso, "metodo_distancia": metodo,
                      "distancia_estimada_km": 100.0, "tempo_deslocacao_estimado_min": 90}
        self.linhas = linhas
        self.queries = []
        self.commits = 0

    def execute(self, query, params=None):
        q = " ".join(query.split())
        self.queries.append((q, params))
        if q.startswith("SELECT v.id, v.estado, v.regresso_previsto"):
            return Cursor(self.volta)
        if q.startswith("SELECT vis.id, vis.estado, vis.inicio_previsto"):
            return Cursor(self.linhas)
        if q.startswith("SELECT ST_Y(geom::geometry) AS lat"):
            return Cursor({"lat": 38.016, "lng": -7.872})
        if "FATOR_TEMPO_VIAGEM" in q:
            return Cursor(None)
        return Cursor()

    def commit(self):
        self.commits += 1

    def rollback(self):
        pass

    def escritas(self, prefixo):
        return [p for q, p in self.queries if q.startswith(prefixo)]


@pytest.fixture
def sem_obter(monkeypatch):
    monkeypatch.setattr(voltas, "obter", lambda volta_id, conn, utilizador: {"id": volta_id})


@pytest.fixture
def ors(monkeypatch):
    # Com a paragem: 2 troços de 20 min/15 km; sem ela: 1 troço de 30 min/20 km.
    def rota(pontos):
        if len(pontos) == 3:
            return {"distancia_km": 30.0, "duracao_min": 40.0, "geometria": [],
                    "trocos": [{"distancia_km": 15.0, "duracao_min": 20.0}] * 2}
        return {"distancia_km": 20.0, "duracao_min": 30.0, "geometria": [],
                "trocos": [{"distancia_km": 20.0, "duracao_min": 30.0}]}
    monkeypatch.setattr(voltas, "calcular_rota", rota)


def test_retira_visita_e_avanca_seguintes_com_deslocacao_poupada(sem_obter, ors):
    conn = Conn([
        _linha(1, 1, 101, h(10), h(10, 30)),
        _linha(2, 2, 102, h(11), h(11, 30)),
        _linha(3, 3, 103, h(12), h(12, 30)),
    ])
    assert voltas.retirar_visita(10, 2, conn=conn, utilizador=UTILIZADOR) == {"id": 10}

    # Visita volta a pendente, sem paragem nem equipa.
    pendente = conn.escritas("UPDATE visita SET estado = 'PENDENTE'")
    assert pendente == [(2,)]
    assert conn.escritas("DELETE FROM paragem") == [(102,)]
    assert conn.escritas("INSERT INTO auditoria")[0][:3] == ("2", 3, 10)

    # Poupança: (20 + 20) x 0,7 = 28 -> 14+14; sem paragem 30 x 0,7 = 21 -> 28 - 21 = 7 min.
    # Libertado = 30 (visita) + 7 = 37 min.
    assert conn.escritas("UPDATE visita SET inicio_previsto") == [(h(11, 23), h(11, 53), 3)]
    assert conn.escritas("UPDATE volta SET regresso_previsto") == [(h(12, 53), 10)]
    assert conn.escritas("UPDATE paragem SET distancia_desde_anterior_km") == [(20.0, 10, 3)]
    assert conn.escritas("UPDATE volta SET distancia_estimada_km")[0] == (10.0, 7, 10)
    assert conn.commits == 1


def test_paragem_com_outra_visita_nao_poupa_deslocacao(sem_obter, ors):
    conn = Conn([
        _linha(1, 1, 101, h(10), h(10, 30)),
        _linha(2, 1, 101, h(10, 30), h(11)),
        _linha(3, 2, 102, h(11, 30), h(12)),
    ])
    voltas.retirar_visita(10, 1, conn=conn, utilizador=UTILIZADOR)

    assert conn.escritas("DELETE FROM paragem") == []
    assert conn.escritas("UPDATE volta SET regresso_previsto") == [(h(13), 10)]  # só os 30 min da visita
    assert conn.escritas("UPDATE volta SET distancia_estimada_km") == []


def test_volta_sem_rota_por_estrada_nao_chama_ors(sem_obter, monkeypatch):
    chamadas = []
    monkeypatch.setattr(voltas, "calcular_rota", lambda pontos: chamadas.append(pontos))
    conn = Conn([_linha(1, 1, 101, h(10), h(10, 30)), _linha(2, 2, 102, h(10, 30), h(11))], metodo=None)
    voltas.retirar_visita(10, 1, conn=conn, utilizador=UTILIZADOR)
    assert chamadas == []
    assert conn.escritas("UPDATE visita SET inicio_previsto") == [(h(10), h(10, 30), 2)]


@pytest.mark.parametrize("linhas, visita_id, estado_volta, codigo", [
    ([_linha(1, 1, 101, h(10), h(10, 30)), _linha(2, 2, 102, h(11), h(11, 30))], 99, "CONFIRMADA", 404),
    ([_linha(1, 1, 101, h(10), h(10, 30), estado="EM_CURSO", inicio_real=h(10)),
      _linha(2, 2, 102, h(11), h(11, 30))], 1, "EM_CURSO", 409),            # já começou
    ([_linha(1, 1, 101, h(10), h(10, 30)),
      _linha(2, 2, 102, h(11), h(11, 30), estado="CANCELADA")], 1, "CONFIRMADA", 409),  # única ativa
    ([_linha(1, 1, 101, h(10), h(10, 30)), _linha(2, 2, 102, h(11), h(11, 30))], 1, "CONCLUIDA", 409),
])
def test_recusas_nao_escrevem_nada(sem_obter, ors, linhas, visita_id, estado_volta, codigo):
    conn = Conn(linhas, estado=estado_volta)
    with pytest.raises(HTTPException) as erro:
        voltas.retirar_visita(10, visita_id, conn=conn, utilizador=UTILIZADOR)
    assert erro.value.status_code == codigo
    assert not [q for q, _ in conn.queries if q.startswith(("UPDATE", "INSERT", "DELETE"))]
    assert conn.commits == 0
