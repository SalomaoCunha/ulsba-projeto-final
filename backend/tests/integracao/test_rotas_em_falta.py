"""Preenchimento das rotas em falta contra a BD real, com o ORS simulado.

O serviço grava volta a volta (autocommit). Aqui corre dentro da transação do
teste, em que cada gravação é um savepoint: "SET CONSTRAINTS ALL IMMEDIATE"
faz as restrições diferidas valerem logo em cada uma, como no COMMIT real.
"""
import psycopg
import pytest

from app.services import rotas_em_falta


@pytest.fixture
def rota_falsa(monkeypatch):
    def estimar(conn, local_ids):
        n = len(local_ids) + 1
        return {"distancia_km": 10.0 * n, "duracao_min": 20.0 * n,
                "geometria": [[38.0, -7.8], [38.1, -7.7], [38.0, -7.8]],
                "trocos": [{"distancia_km": 10.0, "duracao_min": 20.0}] * n}

    monkeypatch.setattr(rotas_em_falta, "estimar_rota_volta", estimar)


@pytest.fixture
def voltas_sem_rota(conn):
    ids = [l["id"] for l in conn.execute(
        "SELECT id FROM volta v WHERE estado = 'CONCLUIDA' "
        "AND EXISTS (SELECT 1 FROM paragem p WHERE p.volta_id = v.id) ORDER BY id LIMIT 3"
    ).fetchall()]
    if len(ids) < 3:
        pytest.skip("A BD não tem três voltas concluídas.")
    conn.execute(
        "UPDATE volta SET percurso_estimado = NULL, distancia_estimada_km = NULL, metodo_distancia = NULL, "
        "tempo_deslocacao_estimado_min = NULL WHERE id = ANY(%s)", (ids,))
    conn.execute("SET CONSTRAINTS ALL IMMEDIATE")
    return ids


def _volta(conn, volta_id):
    return conn.execute(
        "SELECT distancia_estimada_km AS km, metodo_distancia::text AS metodo, tempo_deslocacao_estimado_min AS tempo, "
        "percurso_estimado IS NOT NULL AS percurso, regresso_previsto FROM volta WHERE id = %s", (volta_id,)
    ).fetchone()


def test_preenche_volta_antiga_que_ja_nao_passa_na_validacao(conn, rota_falsa, voltas_sem_rota):
    # Um profissional entra na equipa só depois da volta: a volta deixa de
    # cumprir as regras de tripulação, mas tem de receber a rota na mesma.
    # session_replication_role: cria o estado inválido sem disparar gatilhos.
    alvo = voltas_sem_rota[0]
    conn.execute("SET LOCAL session_replication_role = replica")
    alteradas = conn.execute("""
        UPDATE equipa_membro em SET valido_desde = v.partida_prevista + interval '1 day', valido_ate = NULL
        FROM volta v JOIN volta_profissional vp ON vp.volta_id = v.id
        WHERE v.id = %s AND em.equipa_id = v.equipa_id AND em.profissional_id = vp.profissional_id
    """, (alvo,)).rowcount
    conn.execute("SET LOCAL session_replication_role = origin")
    assert alteradas > 0
    conn.execute("SET CONSTRAINTS ALL IMMEDIATE")
    with pytest.raises(psycopg.errors.RaiseException), conn.transaction():
        conn.execute("SELECT fn_validar_volta_atual(%s)", (alvo,))  # a volta está mesmo inválida

    antes = _volta(conn, alvo)
    resultado = rotas_em_falta.preencher_rotas_em_falta(conn, pausa_s=0)

    assert resultado["falhadas"] == [] and resultado["sem_rota"] == []
    assert set(voltas_sem_rota) <= set(resultado["preenchidas"])
    depois = _volta(conn, alvo)
    assert depois["percurso"] and depois["metodo"] == "ENCAMINHAMENTO_EXTERNO" and depois["km"] > 0
    assert depois["regresso_previsto"] == antes["regresso_previsto"]  # os horários não mudam


def test_segunda_execucao_nao_tem_nada_a_fazer(conn, rota_falsa, voltas_sem_rota):
    rotas_em_falta.preencher_rotas_em_falta(conn, pausa_s=0)
    assert rotas_em_falta.preencher_rotas_em_falta(conn, pausa_s=0)["total"] == 0


def test_distancia_sem_percurso_e_substituida_pela_rota_atual(conn, rota_falsa, voltas_sem_rota):
    alvo = voltas_sem_rota[0]
    conn.execute("UPDATE volta SET distancia_estimada_km = 999, metodo_distancia = 'ENCAMINHAMENTO_EXTERNO' "
                 "WHERE id = %s", (alvo,))
    rotas_em_falta.preencher_rotas_em_falta(conn, pausa_s=0)
    assert _volta(conn, alvo)["km"] != 999


def test_sem_ors_nada_e_gravado(conn, monkeypatch, voltas_sem_rota):
    monkeypatch.setattr(rotas_em_falta, "estimar_rota_volta", lambda conn, local_ids: None)
    resultado = rotas_em_falta.preencher_rotas_em_falta(conn, pausa_s=0)
    assert resultado["preenchidas"] == [] and set(voltas_sem_rota) <= set(resultado["sem_rota"])
    assert _volta(conn, voltas_sem_rota[0])["km"] is None


def test_bd_recusa_distancia_em_linha_reta(conn, voltas_sem_rota):
    with pytest.raises(psycopg.errors.CheckViolation):
        conn.execute("UPDATE volta SET distancia_estimada_km = 10, metodo_distancia = 'LINHA_RETA' WHERE id = %s",
                     (voltas_sem_rota[0],))


def test_confirmacao_continua_a_ser_validada(conn, voltas_sem_rota):
    # A 0013 só deixou de validar as colunas da rota: mexer no que é
    # operacional continua a exigir uma tripulação válida.
    conn.execute("SET CONSTRAINTS ALL DEFERRED")
    conn.execute("DELETE FROM visita_participante vp USING visita v JOIN paragem p ON p.id = v.paragem_id "
                 "WHERE vp.visita_id = v.id AND p.volta_id = %s", (voltas_sem_rota[0],))
    conn.execute("DELETE FROM volta_profissional WHERE volta_id = %s", (voltas_sem_rota[0],))
    conn.execute("UPDATE volta SET estado = 'CONCLUIDA' WHERE id = %s", (voltas_sem_rota[0],))
    with pytest.raises(psycopg.errors.RaiseException):
        conn.execute("SET CONSTRAINTS trg_volta_validar_confirmacao IMMEDIATE")
