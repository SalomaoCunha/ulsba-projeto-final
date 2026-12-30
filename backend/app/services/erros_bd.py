"""Traduz os erros do PostgreSQL para mensagens que o utilizador percebe.

Um só sítio para todas: os routers e o tratamento global em main.py usam
traduzir_erro(). Sem isto, apareciam no ecrã mensagens em inglês com nomes de
tabelas e restrições (ex.: ck_local_codigo_postal), ou um erro 500.
"""
import logging
import re

import psycopg

logger = logging.getLogger(__name__)

# Restrições com uma explicação própria: (código HTTP, mensagem).
RESTRICOES = {
    "ex_visita_utente_sem_sobreposicao": (409, "O utente já tem outra visita marcada a essa hora."),
    "ex_volta_viatura_sem_sobreposicao": (409, "A viatura já está noutra volta confirmada a essa hora."),
    "ex_volta_equipa_sem_sobreposicao": (409, "A equipa já está noutra volta confirmada a essa hora."),
    "uq_paragem_local": (409, "Esse local já faz parte da volta."),
    "uq_utente_numero_utente": (409, "Já existe um utente com este número de utente."),
    "ck_utente_nascimento": (400, "A data de nascimento não pode ser no futuro."),
    "ck_local_codigo_postal": (400, "Código postal inválido. Use o formato 7800-123."),
    "ck_local_nome_obrigatorio": (400, "Indique o nome da instituição."),
    "ck_volta_intervalo_previsto": (400, "O regresso previsto tem de ser depois da partida."),
    "ck_volta_intervalo_real": (400, "O regresso real não pode ser antes da saída real."),
    "ck_visita_intervalo_previsto": (400, "O fim da visita tem de ser depois do início."),
    "ck_visita_intervalo_real": (400, "O fim real da visita não pode ser antes do início."),
}

# Por código de erro do PostgreSQL (SQLSTATE).
CODIGOS = {
    "22003": (400, "Número fora dos limites permitidos."),
    "22007": (400, "Data ou hora com formato inválido."),
    "22008": (400, "Data ou hora fora dos limites permitidos."),
    "22021": (400, "O texto tem caracteres não permitidos."),
    "22P02": (400, "Valor com formato inválido."),
    "23502": (400, "Falta preencher um campo obrigatório."),
    "23503": (409, "O registo indicado não existe ou ainda está a ser usado."),
    "23505": (409, "Já existe um registo com estes dados."),
    "23514": (400, "Um dos valores não é permitido."),
    "23P01": (409, "Conflito de horário com outro registo."),
    "40001": (409, "Os dados mudaram entretanto. Tente novamente."),
    "40P01": (409, "Os dados mudaram entretanto. Tente novamente."),
}


def traduzir_erro(erro: psycopg.Error) -> tuple[int, str]:
    """Devolve (código HTTP, mensagem em português)."""
    texto = str(erro)
    primeira_linha = texto.split("\n", 1)[0]
    restricao = erro.diag.constraint_name
    if restricao is None:
        restricao = next((nome for nome in RESTRICOES if nome in texto), None)
    if restricao in RESTRICOES:
        return RESTRICOES[restricao]

    codigo = erro.sqlstate
    if codigo == "P0001":
        # RAISE EXCEPTION das nossas funções: a mensagem já é em português.
        return 400, primeira_linha
    if codigo == "22001":
        limite = re.search(r"\((\d+)\)", primeira_linha)
        maximo = f": o máximo são {limite.group(1)} caracteres" if limite else ""
        return 400, f"Texto demasiado longo{maximo}."
    if codigo in CODIGOS:
        return CODIGOS[codigo]
    if "NUL (0x00)" in texto:
        return CODIGOS["22021"]
    if isinstance(erro, (psycopg.OperationalError, psycopg.InterfaceError)):
        return 503, "A base de dados está indisponível. Tente novamente dentro de momentos."
    logger.error("Erro de base de dados não previsto (%s): %s", codigo, primeira_linha)
    return 500, "Ocorreu um erro inesperado. Nada foi gravado."
