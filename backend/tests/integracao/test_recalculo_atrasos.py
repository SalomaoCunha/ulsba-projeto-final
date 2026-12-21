"""RF47 contra a BD real: propor, confirmar e detetar conflitos de recursos.

O commit é substituído pela verificação imediata das restrições diferidas: a BD
valida tudo o que validaria no COMMIT, mas a transação é revertida no fim.
"""
from datetime import timedelta

import pytest

from app.routers import voltas_execucao


@pytest.fixture
def volta(conn, monkeypatch):
    monkeypatch.setattr(voltas_execucao, "commit_ou_erro", lambda c: c.execute("SET CONSTRAINTS ALL IMMEDIATE"))
    # Só o SQL do recálculo interessa aqui; as permissões têm testes próprios.
    monkeypatch.setattr(voltas_execucao, "exigir_execucao_volta", lambda *a, **k: None)
    linha = conn.execute("""
        SELECT v.* FROM volta v
        JOIN paragem p ON p.volta_id = v.id JOIN visita vis ON vis.paragem_id = p.id
        WHERE v.estado = 'CONFIRMADA' AND v.partida_real IS NULL
        GROUP BY v.id
        HAVING count(*) >= 2 AND bool_and(vis.estado = 'PLANEADA')
        ORDER BY v.id LIMIT 1
    """).fetchone()
    if linha is None:
        pytest.skip("A BD não tem uma volta confirmada por iniciar com duas visitas.")
    return linha


@pytest.fixture
def cliente(conn, cliente_como, utilizador_geral):
    # A auditoria referencia o autor, por isso tem de existir (ou ser nulo).
    autor = conn.execute("SELECT min(id) AS id FROM utilizador").fetchone()["id"]
    return cliente_como({**utilizador_geral, "id": autor})


def _horarios(conn, volta_id):
    return {l["id"]: (l["inicio_previsto"], l["fim_previsto"]) for l in conn.execute("""
        SELECT vis.id, vis.inicio_previsto, vis.fim_previsto
        FROM visita vis JOIN paragem p ON p.id = vis.paragem_id WHERE p.volta_id = %s
    """, (volta_id,)).fetchall()}


def _pedido(volta, minutos=1):
    return {"partida_real": (volta["partida_prevista"] + timedelta(minutes=minutos)).isoformat()}


def test_confirmar_saida_atrasada_empurra_todas_as_visitas(conn, volta, cliente):
    url = f"/api/v1/voltas/{volta['id']}/horarios-reais"
    antes = _horarios(conn, volta["id"])

    previsao = cliente.put(url, json=_pedido(volta)).json()
    assert previsao["conflitos"] == []
    assert len(previsao["visitas_alteradas"]) == len(antes)
    assert all(v["utente_nome"] and v["inicio_atual"] for v in previsao["visitas_alteradas"])
    assert _horarios(conn, volta["id"]) == antes  # a proposta não grava nada

    resposta = cliente.put(
        url, json={**_pedido(volta), "confirmar": True, "token_previsao": previsao["token_previsao"]}
    )
    assert resposta.status_code == 200, resposta.text
    atraso = timedelta(minutes=1)
    assert _horarios(conn, volta["id"]) == {i: (a + atraso, b + atraso) for i, (a, b) in antes.items()}
    regresso = conn.execute("SELECT regresso_previsto FROM volta WHERE id = %s", (volta["id"],)).fetchone()
    assert regresso["regresso_previsto"] == volta["regresso_previsto"] + atraso


def test_conflito_de_viatura_aparece_na_proposta_e_impede_gravar(conn, volta, cliente):
    autor = conn.execute("SELECT min(id) AS id FROM utilizador").fetchone()["id"]
    if autor is None:
        pytest.skip("Sem utilizadores para registar a indisponibilidade.")
    conn.execute("""
        INSERT INTO viatura_indisponibilidade (viatura_id, tipo, inicio, fim, criada_por)
        VALUES (%s, (enum_range(NULL::tipo_indisponibilidade))[1], %s, %s, %s)
    """, (volta["viatura_id"], volta["regresso_previsto"] + timedelta(minutes=5),
          volta["regresso_previsto"] + timedelta(minutes=30), autor))
    url = f"/api/v1/voltas/{volta['id']}/horarios-reais"
    antes = _horarios(conn, volta["id"])

    previsao = cliente.put(url, json=_pedido(volta, 20)).json()
    assert any("viatura está indisponível" in c for c in previsao["conflitos"])
    resposta = cliente.put(
        url, json={**_pedido(volta, 20), "confirmar": True, "token_previsao": previsao["token_previsao"]}
    )
    assert resposta.status_code == 409
    assert _horarios(conn, volta["id"]) == antes


def test_conflito_com_outra_volta_da_mesma_equipa_aparece_na_proposta(conn, volta, cliente):
    # Outra volta igual (equipa, viatura), a começar 5 min depois do regresso previsto.
    outra = conn.execute("""
        INSERT INTO volta (data, equipa_id, viatura_id, partida_prevista, regresso_previsto, criada_por,
                           estado, confirmada_por, confirmada_em)
        SELECT data, equipa_id, viatura_id, regresso_previsto + interval '5 min',
               regresso_previsto + interval '60 min', criada_por, estado, confirmada_por, confirmada_em
        FROM volta WHERE id = %s RETURNING id
    """, (volta["id"],)).fetchone()["id"]

    url = f"/api/v1/voltas/{volta['id']}/horarios-reais"
    assert cliente.put(url, json=_pedido(volta, 5)).json()["conflitos"] == []
    conflitos = cliente.put(url, json=_pedido(volta, 20)).json()["conflitos"]
    assert len(conflitos) == 1
    assert f"Volta #{outra}" in conflitos[0] and "a viatura e a equipa" in conflitos[0]
