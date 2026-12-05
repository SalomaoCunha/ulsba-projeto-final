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
from app.schemas import VoltaCriar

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
        if texto.startswith("SELECT ID, LOCAL_ID FROM UTENTE"):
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
