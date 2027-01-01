from datetime import date, datetime, time, timedelta, timezone
from zoneinfo import ZoneInfo

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.db import get_conn
from app.routers import voltas, voltas_execucao
from app.routers.auth import get_current_user
from app.services.horarios_volta import (
    VisitaAgendaItem,
    ajustar_por_atraso_saida,
    ajustar_por_atraso_visita,
    calcular_resumo_volta,
    horario_cobre_deslocacoes,
    replanear_com_deslocacoes,
)

LISBON = ZoneInfo("Europe/Lisbon")
DIA = date(2026, 11, 12)


def _dt(hora: int, minuto: int) -> datetime:
    return datetime(2026, 11, 12, hora, minuto, tzinfo=LISBON)


def _visitas_base() -> list[VisitaAgendaItem]:
    return [
        VisitaAgendaItem(
            visita_id=1,
            paragem_ordem=1,
            estado="PLANEADA",
            inicio_previsto=_dt(10, 0),
            fim_previsto=_dt(10, 45),
        ),
        VisitaAgendaItem(
            visita_id=2,
            paragem_ordem=2,
            estado="PLANEADA",
            inicio_previsto=_dt(11, 15),
            fim_previsto=_dt(11, 50),
        ),
        VisitaAgendaItem(
            visita_id=3,
            paragem_ordem=3,
            estado="PLANEADA",
            inicio_previsto=_dt(12, 30),
            fim_previsto=_dt(13, 0),
        ),
    ]


# ---------------------------------------------------------------------
# 1. Atraso na saída real
# ---------------------------------------------------------------------
def test_atraso_saida_ajusta_todas_as_visitas_e_regresso_sem_comprometer_beja():
    resultado = ajustar_por_atraso_saida(
        data_volta=DIA,
        partida_prevista=_dt(9, 30),
        regresso_previsto=_dt(15, 0),
        partida_real_anterior=None,
        nova_partida_real=_dt(10, 0),  # +30 min de atraso
        visitas=_visitas_base(),
        hora_limite_beja=time(16, 0),
    )

    assert resultado.atraso_aplicado_min == 30
    assert resultado.novo_regresso_previsto == _dt(15, 30)
    assert len(resultado.visitas_ajustadas) == 3

    assert resultado.visitas_ajustadas[0].inicio_previsto == _dt(10, 30)
    assert resultado.visitas_ajustadas[0].fim_previsto == _dt(11, 15)
    assert resultado.visitas_ajustadas[1].inicio_previsto == _dt(11, 45)
    assert resultado.visitas_ajustadas[1].fim_previsto == _dt(12, 20)
    assert resultado.visitas_ajustadas[2].inicio_previsto == _dt(13, 0)
    assert resultado.visitas_ajustadas[2].fim_previsto == _dt(13, 30)

    assert resultado.compromete_regresso_beja is False
    assert resultado.excesso_regresso_beja_min == 0
    assert resultado.aviso_regresso_beja is None


def test_atraso_saida_avisa_quando_compromete_regresso_a_beja_sem_bloquear():
    resultado = ajustar_por_atraso_saida(
        data_volta=DIA,
        partida_prevista=_dt(9, 30),
        regresso_previsto=_dt(15, 30),
        partida_real_anterior=None,
        nova_partida_real=_dt(10, 15),  # +45 min -> regresso vai para 16:15
        visitas=_visitas_base(),
        hora_limite_beja=time(16, 0),
    )

    assert resultado.atraso_aplicado_min == 45
    assert resultado.novo_regresso_previsto == _dt(16, 15)
    assert resultado.compromete_regresso_beja is True
    assert resultado.excesso_regresso_beja_min == 15
    assert resultado.aviso_regresso_beja is not None
    assert "16:15" in resultado.aviso_regresso_beja
    assert "16:00" in resultado.aviso_regresso_beja


def test_saida_real_pontual_ou_antecipada_nao_altera_horarios():
    resultado = ajustar_por_atraso_saida(
        data_volta=DIA,
        partida_prevista=_dt(9, 30),
        regresso_previsto=_dt(15, 0),
        partida_real_anterior=None,
        nova_partida_real=_dt(9, 20),
        visitas=_visitas_base(),
    )

    assert resultado.atraso_aplicado_min == 0
    assert resultado.visitas_ajustadas == []
    assert resultado.novo_regresso_previsto == _dt(15, 0)


# ---------------------------------------------------------------------
# 2. Atraso numa visita intermédia
# ---------------------------------------------------------------------
def test_atraso_visita_intermedia_ajusta_apenas_seguintes_e_regresso():
    visitas = _visitas_base()
    # Visita 1 já foi concluída a horas
    visitas[0].estado = "CONCLUIDA"
    visitas[0].inicio_real = _dt(10, 0)
    visitas[0].fim_real = _dt(10, 45)

    # Visita 2 (intermédia) estava prevista terminar às 11:50 mas só terminou às 12:20 (+30 min)
    resultado = ajustar_por_atraso_visita(
        data_volta=DIA,
        regresso_previsto=_dt(15, 45),
        visita_id=2,
        novo_inicio_real=_dt(11, 15),
        novo_fim_real=_dt(12, 20),
        visitas=visitas,
        hora_limite_beja=time(16, 0),
    )

    assert resultado.atraso_aplicado_min == 30
    assert resultado.novo_regresso_previsto == _dt(16, 15)
    # Apenas a visita 3 (posterior à visita 2) é deslocada; a visita 1 não é tocada
    assert [v.visita_id for v in resultado.visitas_ajustadas] == [3]
    assert resultado.visitas_ajustadas[0].inicio_previsto == _dt(13, 0)
    assert resultado.visitas_ajustadas[0].fim_previsto == _dt(13, 30)

    # Atraso compromete o regresso às 16:00 em 15 min -> aviso, não bloqueio
    assert resultado.compromete_regresso_beja is True
    assert resultado.excesso_regresso_beja_min == 15
    assert resultado.aviso_regresso_beja is not None


def test_atraso_visita_intermedia_recusa_duracao_negativa_ou_nula():
    with pytest.raises(ValueError, match="estritamente posterior"):
        ajustar_por_atraso_visita(
            data_volta=DIA,
            regresso_previsto=_dt(15, 0),
            visita_id=2,
            novo_inicio_real=_dt(11, 30),
            novo_fim_real=_dt(11, 20),
            visitas=_visitas_base(),
        )


# ---------------------------------------------------------------------
# 3. Coerência de horários e totais (duração e distância)
# ---------------------------------------------------------------------
def test_totais_volta_coerentes_duracao_e_distancia():
    paragens = [
        {
            "ordem": 1,
            "distancia_desde_anterior_km": 12.5,
            "visitas": [
                {
                    "visita_id": 1,
                    "utente_nome": "Maria Teresa",
                    "visita_estado": "CONCLUIDA",
                    "inicio_previsto": _dt(10, 0),
                    "fim_previsto": _dt(10, 45),
                    "inicio_real": _dt(10, 5),
                    "fim_real": _dt(10, 50),
                }
            ],
        },
        {
            "ordem": 2,
            "distancia_desde_anterior_km": 18.0,
            "visitas": [
                {
                    "visita_id": 2,
                    "utente_nome": "José António",
                    "visita_estado": "PLANEADA",
                    "inicio_previsto": _dt(11, 15),
                    "fim_previsto": _dt(11, 50),
                    "inicio_real": None,
                    "fim_real": None,
                }
            ],
        },
    ]

    resumo = calcular_resumo_volta(
        data_volta=DIA,
        partida_prevista=_dt(9, 30),
        regresso_previsto=_dt(15, 0),
        partida_real=_dt(9, 40),
        regresso_real=None,
        distancia_estimada_km=42.0,  # >= 12.5 + 18.0 = 30.5 (inclui regresso a Beja)
        distancia_real_km=None,
        paragens=paragens,
        hora_limite_beja=time(16, 0),
    )

    assert resumo["duracao_prevista_volta_min"] == 320  # 5h20: conta desde a saída real (09:40)
    assert resumo["duracao_prevista_visitas_min"] == 80  # 45 + 35
    assert resumo["duracao_real_visitas_min"] == 45
    # Sem cálculo real de rota/distância implementado, este campo nunca é
    # inferido por subtração (ver comentário em calcular_resumo_volta) —
    # fica sempre None, para o frontend mostrar "Por calcular".
    assert resumo["tempo_deslocacao_previsto_min"] is None
    assert resumo["atraso_saida_min"] == 10
    assert resumo["distancia_paragens_soma_km"] == 30.5
    assert resumo["compromete_regresso_beja"] is False
    assert resumo["alertas_coerencia"] == []


def test_totais_volta_deteta_incoerencias_de_horarios_e_distancia():
    paragens = [
        {
            "ordem": 1,
            "distancia_desde_anterior_km": 25.0,
            "visitas": [
                {
                    "visita_id": 1,
                    "utente_nome": "Utente A",
                    "visita_estado": "PLANEADA",
                    "inicio_previsto": _dt(11, 0),
                    "fim_previsto": _dt(12, 0),
                    "inicio_real": None,
                    "fim_real": None,
                }
            ],
        },
        {
            "ordem": 2,
            "distancia_desde_anterior_km": 20.0,
            "visitas": [
                {
                    "visita_id": 2,
                    "utente_nome": "Utente B",
                    "visita_estado": "PLANEADA",
                    "inicio_previsto": _dt(11, 30),  # sobrepõe Utente A
                    "fim_previsto": _dt(15, 30),     # ultrapassa regresso previsto 15:00
                    "inicio_real": None,
                    "fim_real": None,
                }
            ],
        },
    ]

    resumo = calcular_resumo_volta(
        data_volta=DIA,
        partida_prevista=_dt(9, 30),
        regresso_previsto=_dt(15, 0),
        partida_real=None,
        regresso_real=None,
        distancia_estimada_km=30.0,  # incoerente: menor que soma dos troços (45.0 km)
        distancia_real_km=None,
        paragens=paragens,
        hora_limite_beja=time(16, 0),
    )

    assert any("sobreposto" in a.lower() for a in resumo["alertas_coerencia"])
    assert any("regresso previsto" in a.lower() for a in resumo["alertas_coerencia"])
    assert any("inferior à soma dos troços" in a.lower() for a in resumo["alertas_coerencia"])


def test_totais_volta_nao_gera_alertas_falsos_quando_visitas_partilham_o_horario_da_volta():
    # Enquanto não existir hora por paragem (RF39/RF21), POST /voltas dá a
    # todas as visitas o mesmo inicio_previsto/fim_previsto (o da volta
    # toda) — isto não é um conflito real e não pode gerar "sobreposição"
    # nem fazer a soma das durações "exceder" o total da volta.
    janela_unica = {"inicio_previsto": _dt(9, 30), "fim_previsto": _dt(16, 0)}
    paragens = [
        {
            "ordem": 1,
            "distancia_desde_anterior_km": 10.0,
            "visitas": [
                {"visita_id": 1, "utente_nome": "Utente A", "visita_estado": "PLANEADA", **janela_unica},
            ],
        },
        {
            "ordem": 2,
            "distancia_desde_anterior_km": 8.0,
            "visitas": [
                {"visita_id": 2, "utente_nome": "Utente B", "visita_estado": "PLANEADA", **janela_unica},
            ],
        },
        {
            "ordem": 3,
            "distancia_desde_anterior_km": 5.0,
            "visitas": [
                {"visita_id": 3, "utente_nome": "Utente C", "visita_estado": "PLANEADA", **janela_unica},
            ],
        },
    ]

    resumo = calcular_resumo_volta(
        data_volta=DIA,
        partida_prevista=_dt(9, 30),
        regresso_previsto=_dt(16, 0),
        partida_real=None,
        regresso_real=None,
        distancia_estimada_km=None,
        distancia_real_km=None,
        paragens=paragens,
        hora_limite_beja=time(16, 0),
    )

    assert resumo["duracao_prevista_volta_min"] == 390  # 6h30
    assert resumo["duracao_prevista_visitas_min"] == 390  # janela única, contada uma vez
    assert resumo["tempo_deslocacao_previsto_min"] is None
    assert resumo["alertas_coerencia"] == []


def test_visitas_previstas_excedem_janela_da_volta_gera_alerta():
    # O resto não ocupado por visitas continua a ser calculado internamente
    # (não exposto como "deslocação estimada"), só para detetar quando as
    # visitas previstas, somadas, não cabem na duração prevista da volta.
    paragens = [
        {
            "ordem": 1,
            "distancia_desde_anterior_km": 5.0,
            "visitas": [
                {
                    "visita_id": 1,
                    "utente_nome": "Utente A",
                    "visita_estado": "PLANEADA",
                    "inicio_previsto": _dt(9, 30),
                    "fim_previsto": _dt(16, 30),  # 7h, maior do que a janela da volta toda
                    "inicio_real": None,
                    "fim_real": None,
                }
            ],
        },
    ]

    resumo = calcular_resumo_volta(
        data_volta=DIA,
        partida_prevista=_dt(9, 30),
        regresso_previsto=_dt(16, 0),  # 6h30, menor do que a visita sozinha
        partida_real=None,
        regresso_real=None,
        distancia_estimada_km=None,
        distancia_real_km=None,
        paragens=paragens,
        hora_limite_beja=time(16, 0),
    )

    assert resumo["tempo_deslocacao_previsto_min"] is None
    assert any(
        "soma das durações previstas das visitas excede" in a.lower() for a in resumo["alertas_coerencia"]
    )


# ---------------------------------------------------------------------
# 4. Teste de integração HTTP (FastAPI TestClient sem BD externa)
# ---------------------------------------------------------------------
class _FakeCursor:
    def __init__(self, rows):
        self._rows = rows

    def fetchone(self):
        return self._rows[0] if self._rows else None

    def fetchall(self):
        return list(self._rows)


class _FakeConn:
    """Base de dados em memória mínima para testar os endpoints de horários reais."""

    def __init__(self):
        self.volta = {
            "id": 10,
            "data": DIA,
            "designacao": "RF40-V13",
            "estado": "CONFIRMADA",
            "equipa_id": 1,
            "equipa_codigo": "A",
            "viatura_id": 1,
            "viatura_matricula": "AA-24-BB",
            "partida_prevista": _dt(9, 30),
            "regresso_previsto": _dt(15, 30),
            "partida_real": None,
            "regresso_real": None,
            "distancia_estimada_km": 40.0,
            "metodo_distancia": "LINHA_RETA",
            "distancia_real_km": None,
            "fonte_distancia_real": None,
        }
        self.visitas = [
            {
                "paragem_id": 1,
                "ordem": 1,
                "local_id": 1,
                "distancia_desde_anterior_km": 10.0,
                "local_nome": None,
                "local_morada": "Rua A, 1",
                "local_localidade": "Serpa",
                "lat": 38.01,
                "lng": -7.86,
                "visita_id": 101,
                "utente_id": 1,
                "utente_nome": "Utente 1",
                "visita_estado": "PLANEADA",
                "inicio_previsto": _dt(10, 0),
                "fim_previsto": _dt(10, 45),
                "duracao_estimada_min": 45,
                "inicio_real": None,
                "fim_real": None,
                "duracao_real_min": None,
                "urgencia_designacao": "Urgente 0 dias",
                "urgencia_cor": "#E0392B",
            },
            {
                "paragem_id": 2,
                "ordem": 2,
                "local_id": 2,
                "distancia_desde_anterior_km": 15.0,
                "local_nome": None,
                "local_morada": "Rua B, 2",
                "local_localidade": "Moura",
                "lat": 38.05,
                "lng": -7.88,
                "visita_id": 102,
                "utente_id": 2,
                "utente_nome": "Utente 2",
                "visita_estado": "PLANEADA",
                "inicio_previsto": _dt(11, 15),
                "fim_previsto": _dt(12, 0),
                "duracao_estimada_min": 45,
                "inicio_real": None,
                "fim_real": None,
                "duracao_real_min": None,
                "urgencia_designacao": "Urgente 1 dia",
                "urgencia_cor": "#EF8A1C",
            },
        ]

    def commit(self):
        # No-op: este fake não tem transação real para fechar. Existe para
        # que os endpoints que chamam commit_ou_erro(conn) (ex. registo de
        # horários reais) funcionem neste teste sem precisar de uma BD real.
        pass

    def rollback(self):
        pass

    def execute(self, query: str, params=()):
        q = " ".join(query.split()).upper()

        if "FROM PARAMETRO_SISTEMA" in q:
            return _FakeCursor([{"valor": "16:00"}])

        if q.startswith("SELECT ID, DATA, ESTADO, PARTIDA_PREVISTA"):
            return _FakeCursor([dict(self.volta)] if params[0] == self.volta["id"] else [])

        if q.startswith("SELECT V.ID, V.DATA, V.DESIGNACAO"):
            return _FakeCursor([{**self.volta, "pode_registar_horarios": True, "pode_registar_ocorrencias": True}] if params[4] == self.volta["id"] else [])

        if "AS MEMBRO" in q and "AS ESTADO_PERMITE" in q:
            return _FakeCursor([{"membro": True, "estado_permite": True}])

        if "AS MEMBRO" in q and "SELECT P.ID AS PARAGEM_ID" not in q:
            return _FakeCursor([{"membro": True}])

        if "SELECT VIS.ID AS VISITA_ID, P.ORDEM AS PARAGEM_ORDEM" in q:
            return _FakeCursor(
                [
                    {
                        "visita_id": v["visita_id"],
                        "paragem_ordem": v["ordem"],
                        "estado": v["visita_estado"],
                        "inicio_previsto": v["inicio_previsto"],
                        "fim_previsto": v["fim_previsto"],
                        "inicio_real": v["inicio_real"],
                        "fim_real": v["fim_real"],
                    }
                    for v in self.visitas
                ]
            )

        if "SELECT P.ID AS PARAGEM_ID, P.ORDEM, P.LOCAL_ID" in q:
            return _FakeCursor([{**v, "pode_registar_horarios": v["visita_estado"] in ("PLANEADA", "EM_CURSO"), "pode_registar_ocorrencias": True} for v in self.visitas])

        if q.startswith("UPDATE VISITA SET INICIO_PREVISTO = %S, FIM_PREVISTO = %S"):
            ini_p, fim_p, vid = params
            for v in self.visitas:
                if v["visita_id"] == vid:
                    v["inicio_previsto"] = ini_p
                    v["fim_previsto"] = fim_p
            return _FakeCursor([])

        if q.startswith("UPDATE VISITA SET INICIO_REAL = %S"):
            ini_r, fim_r, est, vid = params
            for v in self.visitas:
                if v["visita_id"] == vid:
                    v["inicio_real"] = ini_r
                    v["fim_real"] = fim_r
                    v["visita_estado"] = est
                    if ini_r and fim_r:
                        v["duracao_real_min"] = round((fim_r - ini_r).total_seconds() / 60, 2)
            return _FakeCursor([])

        if q.startswith("SELECT COUNT(*) AS TOTAL FROM VISITA_PARTICIPANTE"):
            return _FakeCursor([{"total": 1}])

        if q.startswith("UPDATE VOLTA SET PARTIDA_REAL = %S"):
            p_r, r_r, r_p, est, _ = params
            self.volta["partida_real"] = p_r
            self.volta["regresso_real"] = r_r
            self.volta["regresso_previsto"] = r_p
            self.volta["estado"] = est
            return _FakeCursor([])

        if q.startswith("UPDATE VOLTA SET REGRESSO_PREVISTO = %S"):
            self.volta["regresso_previsto"] = params[0]
            return _FakeCursor([])

        return _FakeCursor([])


def _prever_e_confirmar(client, url: str, dados: dict):
    # Fluxo do RF47: primeiro a proposta (não grava), depois a confirmação.
    previsao = client.put(url, json=dados)
    assert previsao.status_code == 200
    return client.put(url, json={**dados, "confirmar": True, "token_previsao": previsao.json()["token_previsao"]})


def test_api_atraso_saida_e_visita_intermedia_nao_bloqueia_e_emite_aviso():
    # Isola o router para testar o comportamento HTTP sem depender de CORS.
    app = FastAPI()
    app.include_router(voltas.router, prefix="/api/v1")
    app.include_router(voltas_execucao.router, prefix="/api/v1")
    fake_conn = _FakeConn()
    app.dependency_overrides[get_conn] = lambda: fake_conn
    app.dependency_overrides[get_current_user] = lambda: {
        "id": 1,
        "nome": "Profissional Teste",
        "perfil": "PROFISSIONAL_SAUDE",
        "ativo": True,
        "vista_geral": False,
    }

    try:
        client = TestClient(app)

        # 1) Atraso na saída de 45 min (09:30 -> 10:15): regresso passa de 15:30 para 16:15 (compromete 16:00)
        pedido_saida = {"partida_real": _dt(10, 15).isoformat()}
        antes = [(v["inicio_previsto"], v["fim_previsto"]) for v in fake_conn.visitas]
        previsao = client.put("/api/v1/voltas/10/horarios-reais", json=pedido_saida).json()
        assert len(previsao["visitas_alteradas"]) == 2
        # Só com a pré-visualização (ou cancelando) nada é gravado.
        assert [(v["inicio_previsto"], v["fim_previsto"]) for v in fake_conn.visitas] == antes
        assert fake_conn.volta["partida_real"] is None
        # Sem token, ou com um token de outra proposta, também não.
        for token in (None, "outro-token-ç"):
            recusado = client.put(
                "/api/v1/voltas/10/horarios-reais",
                json={**pedido_saida, "confirmar": True, "token_previsao": token},
            )
            assert recusado.status_code == 409
        assert fake_conn.volta["partida_real"] is None

        resp_saida = _prever_e_confirmar(client, "/api/v1/voltas/10/horarios-reais", pedido_saida)
        assert resp_saida.status_code == 200
        dados_saida = resp_saida.json()
        assert dados_saida["resumo"]["atraso_saida_min"] == 45
        assert dados_saida["resumo"]["compromete_regresso_beja"] is True
        assert dados_saida["resumo"]["excesso_regresso_beja_min"] == 15
        assert dados_saida["paragens"][0]["visitas"][0]["inicio_previsto"].startswith("2026-11-12T10:45")
        assert dados_saida["paragens"][1]["visitas"][0]["inicio_previsto"].startswith("2026-11-12T12:00")

        # 2) Atraso adicional de 20 min na visita 1 (prevista terminar 11:30, terminou 11:50)
        resp_visita = _prever_e_confirmar(
            client,
            "/api/v1/voltas/10/visitas/101/horarios-reais",
            {
                "inicio_real": _dt(10, 45).isoformat(),
                "fim_real": _dt(11, 50).isoformat(),
            },
        )
        assert resp_visita.status_code == 200
        dados_visita = resp_visita.json()
        # Visita 2 deslocada mais 20 min (12:00 -> 12:20) e regresso passa para 16:35 (+35 min além das 16:00)
        assert dados_visita["paragens"][1]["visitas"][0]["inicio_previsto"].startswith("2026-11-12T12:20")
        assert dados_visita["resumo"]["excesso_regresso_beja_min"] == 35
        assert dados_visita["resumo"]["compromete_regresso_beja"] is True
    finally:
        app.dependency_overrides.clear()

# ---------------------------------------------------------------------
# Correção da saída real (regressão: volta 53, 09:38 -> 11:38 -> 09:38)
# ---------------------------------------------------------------------
def _visitas_deslocadas(minutos: int) -> list[VisitaAgendaItem]:
    # As visitas base já empurradas por uma saída registada anteriormente.
    from datetime import timedelta

    visitas = _visitas_base()
    for v in visitas:
        v.inicio_previsto += timedelta(minutes=minutos)
        v.fim_previsto += timedelta(minutes=minutos)
    return visitas


def test_corrigir_saida_para_mais_cedo_desfaz_o_atraso_aplicado():
    # Registou-se 11:38 por engano (+2h08 sobre as 09:30); corrigir para 09:38
    # tem de recuar as visitas 2 h, e não deixá-las onde estavam.
    resultado = ajustar_por_atraso_saida(
        data_volta=DIA,
        partida_prevista=_dt(9, 30),
        regresso_previsto=_dt(17, 8),
        partida_real_anterior=_dt(11, 38),
        nova_partida_real=_dt(9, 38),
        visitas=_visitas_deslocadas(128),
    )

    assert resultado.atraso_aplicado_min == -120
    assert resultado.novo_regresso_previsto == _dt(15, 8)
    assert [(v.inicio_previsto, v.fim_previsto) for v in resultado.visitas_ajustadas] == [
        (_dt(10, 8), _dt(10, 53)),
        (_dt(11, 23), _dt(11, 58)),
        (_dt(12, 38), _dt(13, 8)),
    ]


def test_registar_a_mesma_saida_outra_vez_nao_desloca_nada():
    resultado = ajustar_por_atraso_saida(
        data_volta=DIA,
        partida_prevista=_dt(9, 30),
        regresso_previsto=_dt(15, 8),
        partida_real_anterior=_dt(9, 38),
        nova_partida_real=_dt(9, 38),
        visitas=_visitas_deslocadas(8),
    )

    assert resultado.atraso_aplicado_min == 0
    assert resultado.visitas_ajustadas == []


def test_corrigir_para_antes_da_prevista_so_recua_ate_a_prevista():
    # Saída registada às 10:00 (+30); afinal saiu às 09:20, antes das 09:30
    # previstas: recua os 30 min, mas não puxa o plano para antes do previsto.
    resultado = ajustar_por_atraso_saida(
        data_volta=DIA,
        partida_prevista=_dt(9, 30),
        regresso_previsto=_dt(15, 30),
        partida_real_anterior=_dt(10, 0),
        nova_partida_real=_dt(9, 20),
        visitas=_visitas_deslocadas(30),
    )

    assert resultado.atraso_aplicado_min == -30
    assert resultado.novo_regresso_previsto == _dt(15, 0)
    assert resultado.visitas_ajustadas[0].inicio_previsto == _dt(10, 0)


def test_correcao_nao_mexe_em_visitas_ja_concluidas():
    visitas = _visitas_deslocadas(120)
    visitas[0].estado = "CONCLUIDA"
    visitas[0].fim_real = _dt(12, 45)

    resultado = ajustar_por_atraso_saida(
        data_volta=DIA,
        partida_prevista=_dt(9, 30),
        regresso_previsto=_dt(17, 0),
        partida_real_anterior=_dt(11, 30),
        nova_partida_real=_dt(9, 30),
        visitas=visitas,
    )

    assert [v.visita_id for v in resultado.visitas_ajustadas] == [2, 3]


# ---------------------------------------------------------------------
# Horas reais das visitas entre a saída e o regresso reais da volta
# ---------------------------------------------------------------------
from fastapi import HTTPException  # noqa: E402

from app.services.voltas_comum import validar_horarios_reais_coerentes  # noqa: E402


def _visita_real(inicio, fim, estado="CONCLUIDA", visita_id=1):
    return VisitaAgendaItem(visita_id=visita_id, paragem_ordem=1, estado=estado,
                            inicio_previsto=inicio, fim_previsto=fim, inicio_real=inicio, fim_real=fim)


def test_visita_nao_pode_comecar_antes_da_saida_real():
    # Volta 53: saída real 10:40 e uma visita com início real às 10:23.
    with pytest.raises(HTTPException) as exc:
        validar_horarios_reais_coerentes(
            partida_real=_dt(10, 40), regresso_real=None,
            visitas=[_visita_real(_dt(10, 23), _dt(11, 2))],
        )
    assert exc.value.status_code == 400
    assert "10:23" in exc.value.detail and "10:40" in exc.value.detail


def test_visita_nao_pode_acabar_depois_do_regresso_real():
    with pytest.raises(HTTPException, match="depois do regresso real"):
        validar_horarios_reais_coerentes(
            partida_real=_dt(9, 30), regresso_real=_dt(12, 0),
            visitas=[_visita_real(_dt(11, 0), _dt(12, 15))],
        )


def test_horarios_coerentes_ou_sem_registo_passam():
    validar_horarios_reais_coerentes(
        partida_real=_dt(9, 30), regresso_real=_dt(15, 0),
        visitas=[
            _visita_real(_dt(10, 0), _dt(10, 30)),
            VisitaAgendaItem(visita_id=2, paragem_ordem=2, estado="PLANEADA",
                             inicio_previsto=_dt(8, 0), fim_previsto=_dt(8, 30)),  # sem horas reais
        ],
    )
    # Sem saída real registada não há limite inferior.
    validar_horarios_reais_coerentes(
        partida_real=None, regresso_real=None, visitas=[_visita_real(_dt(7, 0), _dt(7, 30))],
    )


def test_visitas_canceladas_nao_contam():
    validar_horarios_reais_coerentes(
        partida_real=_dt(10, 0), regresso_real=None,
        visitas=[_visita_real(_dt(9, 0), _dt(9, 30), estado="CANCELADA")],
    )


# ---------------------------------------------------------------------
# Início real de uma visita: fim da anterior + deslocação estimada - margem
# ---------------------------------------------------------------------
from app.services import voltas_comum  # noqa: E402


class _ConnParagens:
    """Paragens 1, 2, 3 (locais 101, 102, 103); sem parâmetros configurados."""

    def __init__(self, paragens=((1, 101), (2, 102), (3, 103))):
        self.paragens = [{"id": o, "ordem": o, "local_id": l, "na_rota": True} for o, l in paragens]

    def execute(self, query, params=None):
        class _C:
            def __init__(self, v):
                self.v = v

            def fetchall(self):
                return self.v or []

            def fetchone(self):
                return None

        if "FROM paragem" in query:
            return _C(self.paragens)
        return _C(None)  # parametro_sistema: fator 0,7 e margem 30% por omissão


@pytest.fixture
def rota_fixa(monkeypatch):
    # Base->P1 20 min, P1->P2 40 min, P2->P3 10 min, P3->Base 30 min (ORS).
    # Com o fator 0,7: 14, 28, 7 min; com 30% de margem: mínimos 9, 19, 4 min.
    chamadas = []

    def estimar(conn, local_ids):
        chamadas.append(local_ids)
        return {"trocos": [{"duracao_min": m} for m in (20, 40, 10, 30)]}

    monkeypatch.setattr(voltas_comum, "estimar_rota_volta", estimar)
    return chamadas


def _visitas_reais():
    return [
        VisitaAgendaItem(visita_id=1, paragem_ordem=1, estado="CONCLUIDA",
                         inicio_previsto=_dt(10, 0), fim_previsto=_dt(10, 30),
                         inicio_real=_dt(10, 0), fim_real=_dt(10, 30)),
        VisitaAgendaItem(visita_id=2, paragem_ordem=2, estado="PLANEADA",
                         inicio_previsto=_dt(11, 0), fim_previsto=_dt(11, 30)),
    ]


def _validar(visitas, visita_id, inicio, partida_real=_dt(9, 45), conn=None):
    voltas_comum.validar_inicio_real_apos_deslocacao(
        conn or _ConnParagens(), volta_id=53, partida_real=partida_real,
        visitas=visitas, visita_id=visita_id, novo_inicio_real=inicio,
    )


def test_inicio_real_antes_do_fim_anterior_mais_deslocacao_e_recusado(rota_fixa):
    # Anterior acabou às 10:30; deslocação estimada 28 min, mínimo 19 -> 10:49.
    with pytest.raises(HTTPException) as exc:
        _validar(_visitas_reais(), 2, _dt(10, 35))
    assert exc.value.status_code == 400
    assert "10:49" in exc.value.detail and "10:30" in exc.value.detail and "28 min" in exc.value.detail


def test_margem_aceita_viagem_mais_rapida_do_que_a_estimada(rota_fixa):
    _validar(_visitas_reais(), 2, _dt(10, 49))  # 19 min depois: dentro da margem
    _validar(_visitas_reais(), 2, _dt(11, 5))


def test_primeira_visita_conta_a_partir_da_saida_real(rota_fixa):
    visitas = _visitas_reais()
    visitas[0].inicio_real = visitas[0].fim_real = None
    # Saída 09:45 + Base->P1 (14 min estimados, mínimo 9) -> 09:54.
    with pytest.raises(HTTPException, match="09:54"):
        _validar(visitas, 1, _dt(9, 50))
    _validar(visitas, 1, _dt(9, 54))


def test_mesmo_local_basta_comecar_depois_do_fim_anterior(rota_fixa):
    visitas = _visitas_reais()
    visitas[1].paragem_ordem = 1  # mesma paragem que a visita 1
    with pytest.raises(HTTPException, match="sem deslocação"):
        _validar(visitas, 2, _dt(10, 25))
    _validar(visitas, 2, _dt(10, 30))
    assert rota_fixa == []  # nem foi preciso pedir a rota


def test_sem_referencia_ou_sem_rota_nao_bloqueia(monkeypatch, rota_fixa):
    visitas = _visitas_reais()
    visitas[0].fim_real = None  # anterior ainda sem fim real
    _validar(visitas, 2, _dt(10, 31))

    monkeypatch.setattr(voltas_comum, "estimar_rota_volta", lambda conn, ids: None)
    _validar(_visitas_reais(), 2, _dt(10, 31))  # ORS indisponível


def test_paragens_nao_seguidas_nao_bloqueiam(rota_fixa):
    # A anterior não cancelada está na paragem 1 e esta na 3 (a 2 só tinha
    # visitas canceladas): não há um troço direto para comparar.
    visitas = _visitas_reais()
    visitas[1].paragem_ordem = 3
    _validar(visitas, 2, _dt(10, 31))


# ---------------------------------------------------------------------
# Regresso real: fim da última visita + deslocação até Beja - margem
# ---------------------------------------------------------------------
def _visitas_ate_p3():
    # Última visita na paragem 3 acabou às 12:00; P3->Base 30 min ORS,
    # 21 estimados, mínimo 14 -> regresso não antes das 12:14.
    return [
        VisitaAgendaItem(visita_id=1, paragem_ordem=1, estado="CONCLUIDA",
                         inicio_previsto=_dt(10, 0), fim_previsto=_dt(10, 30),
                         inicio_real=_dt(10, 0), fim_real=_dt(10, 30)),
        VisitaAgendaItem(visita_id=3, paragem_ordem=3, estado="CONCLUIDA",
                         inicio_previsto=_dt(11, 30), fim_previsto=_dt(12, 0),
                         inicio_real=_dt(11, 30), fim_real=_dt(12, 0)),
    ]


def _validar_regresso(visitas, regresso):
    voltas_comum.validar_regresso_real_apos_deslocacao(
        _ConnParagens(), volta_id=53, visitas=visitas, novo_regresso_real=regresso,
    )


def test_regresso_real_antes_da_deslocacao_ate_beja_e_recusado(rota_fixa):
    with pytest.raises(HTTPException) as exc:
        _validar_regresso(_visitas_ate_p3(), _dt(12, 5))
    assert exc.value.status_code == 400
    detalhe = exc.value.detail
    assert "12:14" in detalhe and "12:00" in detalhe and "21 min" in detalhe and "(3)" in detalhe


def test_regresso_real_dentro_da_margem_e_aceite(rota_fixa):
    _validar_regresso(_visitas_ate_p3(), _dt(12, 14))
    _validar_regresso(_visitas_ate_p3(), _dt(12, 30))


def test_regresso_ignora_canceladas_no_fim(rota_fixa):
    # A última visita é cancelada: conta a anterior, que não está na última
    # paragem -> não há troço direto até Beja, não se bloqueia.
    visitas = _visitas_ate_p3()
    visitas[1].estado = "CANCELADA"
    _validar_regresso(visitas, _dt(10, 35))
    assert rota_fixa == []


def test_regresso_sem_fim_real_ou_sem_rota_nao_bloqueia(monkeypatch, rota_fixa):
    visitas = _visitas_ate_p3()
    visitas[1].fim_real = None
    _validar_regresso(visitas, _dt(12, 1))

    monkeypatch.setattr(voltas_comum, "estimar_rota_volta", lambda conn, ids: None)
    _validar_regresso(_visitas_ate_p3(), _dt(12, 1))


def test_minimos_para_o_frontend_seguem_as_mesmas_regras(rota_fixa):
    # Saída 09:45: visita 1 (P1) a partir das 09:54; visita 3 (P3) não tem
    # mínimo (a anterior não cancelada está na P1, não há troço direto);
    # regresso: fim 12:00 + mínimo 14 min -> 12:14. Rota pedida uma só vez.
    limites = voltas_comum.limites_horarios_reais(
        _ConnParagens(), volta_id=53, partida_real=_dt(9, 45), visitas=_visitas_ate_p3(),
    )
    assert limites["inicio_minimo"] == {1: _dt(9, 54)}
    assert limites["regresso_minimo"] == _dt(12, 14)
    assert len(rota_fixa) == 1


def _segunda_ja_comecada(inicio=_dt(11, 0)):
    visitas = _visitas_reais()
    visitas[1].estado, visitas[1].inicio_real = "EM_CURSO", inicio
    return visitas


def _validar_fim(visitas, fim, visita_id=1):
    voltas_comum.validar_fim_real_antes_da_seguinte(
        _ConnParagens(), volta_id=53, visitas=visitas, visita_id=visita_id, novo_fim_real=fim,
    )


def test_fim_real_deixa_tempo_para_a_viagem_ate_a_visita_seguinte(rota_fixa):
    # A 2.ª começou às 11:00 e a viagem mínima é de 19 min -> fim até às 10:41.
    with pytest.raises(HTTPException) as exc:
        _validar_fim(_segunda_ja_comecada(), _dt(10, 50))
    assert exc.value.status_code == 400
    assert all(t in exc.value.detail for t in ("10:41", "11:00", "28 min"))
    _validar_fim(_segunda_ja_comecada(), _dt(10, 41))


def test_fim_real_sem_troco_direto_so_nao_passa_do_inicio_seguinte(monkeypatch, rota_fixa):
    visitas = _segunda_ja_comecada()
    visitas[1].paragem_ordem = 3
    _validar_fim(visitas, _dt(11, 0))
    with pytest.raises(HTTPException, match="11:00"):
        _validar_fim(visitas, _dt(11, 1))

    monkeypatch.setattr(voltas_comum, "estimar_rota_volta", lambda conn, ids: None)
    _validar_fim(_segunda_ja_comecada(), _dt(11, 0))


def test_fim_real_que_nao_muda_ou_sem_visita_seguinte_nao_bloqueia(rota_fixa):
    visitas = _segunda_ja_comecada(_dt(10, 33))  # já gravado fora do limite
    _validar_fim(visitas, _dt(10, 30))
    _validar_fim(_visitas_reais(), _dt(12, 0))
    assert rota_fixa == []


def test_saida_real_deixa_tempo_para_chegar_a_primeira_visita(rota_fixa):
    # 1.ª visita às 10:00 e viagem mínima de 9 min -> saída até às 09:51.
    validar = lambda hora: voltas_comum.validar_partida_real_antes_da_primeira(  # noqa: E731
        _ConnParagens(), volta_id=53, visitas=_visitas_reais(), nova_partida_real=hora)
    with pytest.raises(HTTPException, match="09:51.*primeira visita"):
        validar(_dt(9, 55))
    validar(_dt(9, 51))


def test_limites_para_o_frontend_incluem_fim_e_saida(rota_fixa):
    limites = voltas_comum.limites_horarios_reais(
        _ConnParagens(), volta_id=53, partida_real=None, visitas=_segunda_ja_comecada(),
    )
    assert limites["fim_maximo"] == {1: _dt(10, 41)}
    assert limites["partida_maxima"] == _dt(9, 51)
    assert len(rota_fixa) == 1


def test_horario_cobre_deslocacoes():
    def visita(i, inicio, fim, **extra):
        return VisitaAgendaItem(**{"visita_id": i, "paragem_ordem": i, "estado": "PLANEADA", "inicio_previsto": inicio,
                                   "fim_previsto": fim, "inicio_real": None, "fim_real": None, **extra})

    base = datetime(2026, 12, 8, 9, 30, tzinfo=timezone.utc)
    m = lambda minutos: base + timedelta(minutes=minutos)  # noqa: E731
    cobre = lambda visitas, regresso: horario_cobre_deslocacoes(  # noqa: E731
        partida=base, regresso=regresso, paragens=[[v] for v in visitas], tempos_viagem_min=[14, 14, 14])

    # Visitas seguidas, sem viagem pelo meio (voltas antigas).
    assert not cobre([visita(1, m(0), m(30)), visita(2, m(30), m(60))], m(60))
    # Há tempo até à primeira visita, mas não entre as duas.
    assert not cobre([visita(1, m(20), m(50)), visita(2, m(50), m(80))], m(120))
    # Só falta o regresso à base.
    assert not cobre([visita(1, m(14), m(44)), visita(2, m(58), m(88))], m(90))
    # Horário justo e horário com folga posta à mão.
    assert cobre([visita(1, m(14), m(44)), visita(2, m(58), m(88))], m(102))
    assert cobre([visita(1, m(30), m(60)), visita(2, m(120), m(150))], m(200))
    # Visita já feita: conta a hora a que acabou mesmo.
    feita = visita(1, m(0), m(30), estado="CONCLUIDA", inicio_real=m(20), fim_real=m(50))
    assert cobre([feita, visita(2, m(64), m(94))], m(108))
    assert not cobre([feita, visita(2, m(60), m(90))], m(108))


# --- Correções de horas reais e visitas a decorrer ------------------------------

def _tres_visitas(**alvo):
    base = [
        dict(visita_id=1, paragem_ordem=1, estado="PLANEADA", inicio_previsto=_dt(11, 0), fim_previsto=_dt(11, 30)),
        dict(visita_id=2, paragem_ordem=2, estado="PLANEADA", inicio_previsto=_dt(12, 0), fim_previsto=_dt(12, 30)),
        dict(visita_id=3, paragem_ordem=3, estado="PLANEADA", inicio_previsto=_dt(13, 0), fim_previsto=_dt(13, 30)),
    ]
    base[0].update(alvo)
    return [VisitaAgendaItem(**v) for v in base]


@pytest.mark.parametrize("corrigido, recuo", [((11, 5), -15), ((10, 51), -20), ((11, 40), 20)])
def test_corrigir_o_inicio_real_move_as_seguintes_so_a_diferenca(corrigido, recuo):
    # Início registado às 11:20 (20 min de atraso): tudo já avançou 20 min.
    visitas = _tres_visitas(estado="EM_CURSO", inicio_real=_dt(11, 20), fim_previsto=_dt(11, 50))
    for v in visitas[1:]:
        v.inicio_previsto += timedelta(minutes=20)
        v.fim_previsto += timedelta(minutes=20)
    ajuste = ajustar_por_atraso_visita(
        data_volta=_dt(0, 0).date(), regresso_previsto=_dt(14, 20), visita_id=1,
        novo_inicio_real=_dt(*corrigido), novo_fim_real=None, visitas=visitas,
    )
    delta = timedelta(minutes=recuo)
    assert ajuste.atraso_aplicado_min == recuo
    assert [v.inicio_previsto for v in ajuste.visitas_ajustadas] == [
        _dt(11, 0), _dt(12, 20) + delta, _dt(13, 20) + delta]
    assert ajuste.visitas_ajustadas[0].fim_previsto == _dt(11, 50) + delta
    assert ajuste.novo_regresso_previsto == _dt(14, 20) + delta


def test_replanear_nao_conta_a_dobrar_o_atraso_da_visita_a_decorrer():
    # Começou 26 min tarde; o fim previsto (11:56) já inclui esse atraso.
    visitas = _tres_visitas(estado="EM_CURSO", inicio_real=_dt(11, 26), fim_previsto=_dt(11, 56))
    ajustadas, regresso = replanear_com_deslocacoes(
        partida=_dt(10, 40), paragens=[[visitas[0]], [visitas[2]]], tempos_viagem_min=[20, 30, 30],
    )
    assert [v.inicio_previsto for v in ajustadas] == [_dt(12, 26)]
    assert regresso == _dt(13, 26)


def test_replanear_mantem_as_visitas_indicadas():
    visitas = _tres_visitas()
    ajustadas, _ = replanear_com_deslocacoes(
        partida=_dt(9, 30), paragens=[[visitas[0]], [visitas[2]]], tempos_viagem_min=[14, 14, 14], manter={1},
    )
    assert [(v.visita_id, v.inicio_previsto) for v in ajustadas] == [(3, _dt(11, 44))]
