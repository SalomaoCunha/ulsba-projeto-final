"""Corre as queries de leitura de todos os routers contra a BD real.

O objetivo é apanhar erros de SQL (sintaxe, colunas inexistentes, placeholders
inválidos, tipos) que os testes com ligação falsa não veem. Um erro no SQL
aparece aqui como exceção do servidor (o TestClient propaga-a).
"""
import pytest

INICIO, FIM = "2026-01-01", "2027-12-31"

# Endpoints de leitura; {utente_id} e {volta_id} são preenchidos com ids reais.
ENDPOINTS_LEITURA = [
    "/api/v1/utentes",
    "/api/v1/utentes?nome=a",
    "/api/v1/utentes/{utente_id}",
    "/api/v1/utentes/{utente_id}/historico-prioridade",
    "/api/v1/utentes/{utente_id}/historico-complexidade",
    "/api/v1/utentes/{utente_id}/historico-equipa",
    "/api/v1/equipas",
    "/api/v1/equipas/profissionais",
    "/api/v1/equipas/funcoes",
    "/api/v1/viaturas",
    f"/api/v1/viaturas/bloqueios?data_inicio={INICIO}&data_fim={FIM}",
    "/api/v1/locais",
    "/api/v1/locais/concelhos",
    "/api/v1/niveis/urgencia",
    "/api/v1/niveis/complexidade",
    "/api/v1/ocorrencias/tipos",
    "/api/v1/ocorrencias?volta_id={volta_id}",
    f"/api/v1/voltas?data_inicio={INICIO}&data_fim={FIM}",
    f"/api/v1/voltas/visitas?data_inicio={INICIO}&data_fim={FIM}",
    "/api/v1/voltas/{volta_id}",
    f"/api/v1/relatorios/resumo?data_inicio={INICIO}&data_fim={FIM}&agrupamento=dia",
    f"/api/v1/relatorios/resumo?data_inicio={INICIO}&data_fim={FIM}&agrupamento=semana",
    f"/api/v1/relatorios/resumo?data_inicio={INICIO}&data_fim={FIM}&agrupamento=mes",
]


@pytest.mark.parametrize("endpoint", ENDPOINTS_LEITURA)
def test_leitura_com_vista_geral(endpoint, cliente_como, utilizador_geral, ids_existentes):
    resposta = cliente_como(utilizador_geral).get(endpoint.format(**ids_existentes))
    assert resposta.status_code == 200, resposta.text


@pytest.mark.parametrize("endpoint", ENDPOINTS_LEITURA)
def test_leitura_com_ambito_restrito(endpoint, cliente_como, utilizador_restrito, ids_existentes):
    # Sem vista geral, os filtros de âmbito acrescentam SQL e parâmetros.
    # Fora do âmbito, 403/404 são respostas válidas; um erro de SQL não.
    resposta = cliente_como(utilizador_restrito).get(endpoint.format(**ids_existentes))
    assert resposta.status_code in (200, 403, 404), resposta.text


def test_relatorio_total_igual_em_qualquer_agrupamento(cliente_como, utilizador_geral):
    # Mudar o agrupamento redistribui as visitas pelos períodos, mas o total
    # do intervalo tem de ser o mesmo (mesmo filtro BETWEEN nas três queries).
    cliente = cliente_como(utilizador_geral)
    totais = {}
    for agrupamento in ("dia", "semana", "mes"):
        dados = cliente.get(
            f"/api/v1/relatorios/resumo?data_inicio={INICIO}&data_fim={FIM}&agrupamento={agrupamento}"
        ).json()
        totais[agrupamento] = sum(item["total"] for item in dados["visitas_por_periodo"])
    assert totais["dia"] == totais["semana"] == totais["mes"], totais


def test_relatorio_prioridades_somam_total_de_utentes(cliente_como, utilizador_geral):
    dados = cliente_como(utilizador_geral).get(
        f"/api/v1/relatorios/resumo?data_inicio={INICIO}&data_fim={FIM}"
    ).json()
    soma = sum(item["total"] for item in dados["utentes_por_prioridade"])
    assert soma == dados["resumo"]["total_utentes"]
