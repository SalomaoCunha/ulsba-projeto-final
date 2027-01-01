"""Retirar visitas de uma volta para ajustar o regresso a Beja.

A visita retirada volta a PENDENTE (fica por agendar) e o horário das
visitas por iniciar é refeito pela rota que sobra (Base -> paragens
restantes -> Base, por estrada, com o fator de correção), a partir da saída
real se já houver. Sem rota, as seguintes avançam só a duração da visita.
"""
from datetime import date, datetime, time, timedelta
from zoneinfo import ZoneInfo

import pytest
from fastapi import HTTPException

from app.routers import voltas_execucao
from app.services import replaneamento
from app.services.horarios_volta import (
    VisitaAgendaItem,
    ajustar_por_retirada_visita,
    replanear_com_deslocacoes,
)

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


def test_replanear_encadeia_deslocacoes_e_mantem_duracoes():
    paragens = [
        [_item(1, 1, h(9, 30), h(10)), _item(2, 1, h(10), h(10, 45))],  # duas visitas no mesmo local
        [_item(3, 2, h(11), h(11, 30))],
    ]
    ajustadas, regresso = replanear_com_deslocacoes(partida=h(9, 30), paragens=paragens, tempos_viagem_min=[15, 20, 25])
    assert [(v.visita_id, v.inicio_previsto, v.fim_previsto) for v in ajustadas] == [
        (1, h(9, 45), h(10, 15)),
        (2, h(10, 15), h(11)),        # 45 min, mantém a duração
        (3, h(11, 20), h(11, 50)),
    ]
    assert regresso == h(12, 15)


def test_replanear_parte_do_fim_real_das_visitas_ja_feitas():
    paragens = [
        [_item(1, 1, h(9, 45), h(10, 15), estado="CONCLUIDA", inicio_real=h(10))],
        [_item(2, 2, h(10, 30), h(11), estado="CANCELADA")],   # não ocupa tempo
        [_item(3, 3, h(11), h(11, 30))],
    ]
    paragens[0][0].fim_real = h(10, 50)
    ajustadas, regresso = replanear_com_deslocacoes(partida=h(9, 30), paragens=paragens, tempos_viagem_min=[15, 10, 10, 20])
    assert [(v.visita_id, v.inicio_previsto) for v in ajustadas] == [(3, h(11, 10))]  # 10:50 + 10 + 10
    assert regresso == h(12)


def test_replanear_exige_um_tempo_por_troco():
    with pytest.raises(ValueError):
        replanear_com_deslocacoes(partida=h(9), paragens=[[_item(1, 1, h(9), h(9, 30))]], tempos_viagem_min=[10])


# --- endpoint ----------------------------------------------------------------

class Cursor:
    def __init__(self, valor=None):
        self.valor = valor

    def fetchone(self):
        return self.valor[0] if isinstance(self.valor, list) else self.valor

    def fetchall(self):
        return self.valor if isinstance(self.valor, list) else []


def _linha(vid, paragem_id, ini, fim, estado="PLANEADA", inicio_real=None, fim_real=None):
    # local_id = paragem_id + 1000, para distinguir nos asserts.
    return {"id": vid, "estado": estado, "inicio_previsto": ini, "fim_previsto": fim,
            "inicio_real": inicio_real, "fim_real": fim_real, "paragem_id": paragem_id,
            "ordem": paragem_id, "local_id": paragem_id + 1000}


class Conn:
    def __init__(self, linhas, *, estado="CONFIRMADA", partida_real=None, regresso=h(13, 30)):
        self.volta = {"id": 10, "estado": estado, "partida_prevista": h(9, 30),
                      "partida_real": partida_real, "regresso_previsto": regresso}
        self.linhas = linhas
        self.queries = []
        self.commits = 0

    def execute(self, query, params=None):
        q = " ".join(query.split())
        self.queries.append((q, params))
        if q.startswith("SELECT v.id, v.estado, v.partida_prevista"):
            return Cursor(self.volta)
        if q.startswith("SELECT vis.id, vis.estado, vis.inicio_previsto"):
            return Cursor(self.linhas)
        return Cursor()  # FATOR_TEMPO_VIAGEM não definido -> 0,7

    def commit(self):
        self.commits += 1

    def rollback(self):
        pass

    def escritas(self, prefixo):
        return [p for q, p in self.queries if q.startswith(prefixo)]


@pytest.fixture
def sem_obter(monkeypatch):
    monkeypatch.setattr(voltas_execucao, "obter", lambda volta_id, conn, utilizador: {"id": volta_id})


@pytest.fixture
def rota(monkeypatch):
    # Cada troço: 20 min / 10 km por estrada (14 min com o fator 0,7).
    pedidos = []

    def estimar(conn, local_ids):
        pedidos.append(local_ids)
        n = len(local_ids) + 1
        return {"distancia_km": 10.0 * n, "duracao_min": 20.0 * n, "geometria": [],
                "trocos": [{"distancia_km": 10.0, "duracao_min": 20.0}] * n}

    monkeypatch.setattr(replaneamento, "estimar_rota_volta", estimar)
    return pedidos


def test_retirar_refaz_horario_pela_rota_que_sobra(sem_obter, rota):
    conn = Conn([
        _linha(1, 101, h(9, 30), h(10)),
        _linha(2, 102, h(10), h(10, 30)),     # retirada
        _linha(3, 103, h(10, 30), h(11)),
    ])
    assert voltas_execucao.retirar_visita(10, 2, conn=conn, utilizador=UTILIZADOR) == {"id": 10}

    assert conn.escritas("UPDATE visita SET estado = 'PENDENTE'") == [(2,)]
    assert conn.escritas("INSERT INTO auditoria")[0][:3] == ("2", 3, 10)
    assert conn.escritas("DELETE FROM paragem") == [(102,)]
    assert rota == [[1101, 1103]]  # Base -> 101 -> 103 -> Base

    # A visita 1 é anterior à retirada e mantém a hora (09:30-10:00); a 3 passa
    # para 14 min depois dela (10:14-10:44) e o regresso para 10:58.
    assert conn.escritas("UPDATE visita SET inicio_previsto") == [(h(10, 14), h(10, 44), 3)]
    assert conn.escritas("UPDATE volta SET regresso_previsto") == [(h(10, 58), 10)]
    assert conn.escritas("UPDATE volta SET distancia_estimada_km") == [(30.0, 42, None, 10)]  # geometria vazia
    assert conn.escritas("UPDATE paragem SET distancia_desde_anterior_km") == [
        (10, [101, 103]), (10.0, 101), (10.0, 103)]
    assert conn.commits == 1


def test_retirar_parte_da_saida_real_e_mantem_visitas_feitas(sem_obter, rota):
    conn = Conn([
        _linha(1, 101, h(9, 30), h(10), estado="CONCLUIDA", inicio_real=h(14, 40), fim_real=h(15, 10)),
        _linha(2, 102, h(10), h(10, 30)),     # retirada
        _linha(3, 103, h(10, 30), h(11)),
    ], estado="EM_CURSO", partida_real=h(14, 17))
    voltas_execucao.retirar_visita(10, 2, conn=conn, utilizador=UTILIZADOR)

    # A visita 1 já aconteceu: não muda; a 3 começa 14 min depois do fim real dela.
    assert conn.escritas("UPDATE visita SET inicio_previsto") == [(h(15, 24), h(15, 54), 3)]
    assert conn.escritas("UPDATE volta SET regresso_previsto") == [(h(16, 8), 10)]


def test_paragem_com_outra_visita_continua_na_rota(sem_obter, rota):
    conn = Conn([
        _linha(1, 101, h(9, 30), h(10)),
        _linha(2, 101, h(10), h(10, 30)),     # retirada, mas a paragem fica com a visita 1
        _linha(3, 102, h(10, 30), h(11)),
    ])
    voltas_execucao.retirar_visita(10, 2, conn=conn, utilizador=UTILIZADOR)
    assert conn.escritas("DELETE FROM paragem") == []
    assert rota == [[1101, 1102]]


def test_sem_rota_as_seguintes_avancam_so_a_duracao(sem_obter, monkeypatch):
    monkeypatch.setattr(replaneamento, "estimar_rota_volta", lambda conn, local_ids: None)
    conn = Conn([_linha(1, 101, h(10), h(10, 30)), _linha(2, 102, h(10, 30), h(11))])
    voltas_execucao.retirar_visita(10, 1, conn=conn, utilizador=UTILIZADOR)
    assert conn.escritas("UPDATE visita SET inicio_previsto") == [(h(10), h(10, 30), 2)]
    assert conn.escritas("UPDATE volta SET regresso_previsto") == [(h(13), 10)]
    assert conn.escritas("UPDATE volta SET distancia_estimada_km") == []
    # A rota guardada ainda passava pela visita retirada: é apagada por inteiro.
    assert conn.escritas(
        "UPDATE volta SET percurso_estimado = NULL, distancia_estimada_km = NULL, metodo_distancia = NULL, "
        "tempo_deslocacao_estimado_min = NULL"
    ) == [(10,)]
    assert conn.escritas("UPDATE paragem SET distancia_desde_anterior_km = NULL") == [(10,)]


@pytest.mark.parametrize("linhas, visita_id, estado_volta, codigo", [
    ([_linha(1, 101, h(10), h(10, 30)), _linha(2, 102, h(11), h(11, 30))], 99, "CONFIRMADA", 404),
    ([_linha(1, 101, h(10), h(10, 30), estado="EM_CURSO", inicio_real=h(10)),
      _linha(2, 102, h(11), h(11, 30))], 1, "EM_CURSO", 409),            # já começou
    ([_linha(1, 101, h(10), h(10, 30)),
      _linha(2, 102, h(11), h(11, 30), estado="CANCELADA")], 1, "CONFIRMADA", 409),  # única ativa
    ([_linha(1, 101, h(10), h(10, 30)), _linha(2, 102, h(11), h(11, 30))], 1, "CONCLUIDA", 409),
])
def test_recusas_nao_escrevem_nada(sem_obter, rota, linhas, visita_id, estado_volta, codigo):
    conn = Conn(linhas, estado=estado_volta)
    with pytest.raises(HTTPException) as erro:
        voltas_execucao.retirar_visita(10, visita_id, conn=conn, utilizador=UTILIZADOR)
    assert erro.value.status_code == codigo
    assert not [q for q, _ in conn.queries if q.startswith(("UPDATE", "INSERT", "DELETE"))]
    assert conn.commits == 0
