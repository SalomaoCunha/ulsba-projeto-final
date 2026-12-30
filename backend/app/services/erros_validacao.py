"""Mensagens em português para os pedidos que o Pydantic recusa (422)."""
from typing import Any

# Nomes dos campos como aparecem nos formulários.
CAMPOS = {
    "nome": "Nome", "numero_utente": "Número de utente", "genero": "Género",
    "data_nascimento": "Data de nascimento", "contacto_telefonico": "Contacto telefónico",
    "morada": "Morada", "localidade": "Localidade", "codigo_postal": "Código postal",
    "motivo": "Motivo", "texto": "Texto", "observacao": "Observação", "notas": "Notas",
    "codigo": "Código", "designacao": "Designação", "matricula": "Matrícula", "lugares": "Lugares",
    "autonomia": "Autonomia", "capacidade_deposito": "Capacidade", "data": "Data",
    "hora_partida": "Hora de partida", "equipa_id": "Equipa", "viatura_id": "Viatura",
    "minutos_atraso": "Minutos de atraso",
}


def _mensagem(erro: dict[str, Any]) -> str:
    tipo, contexto = erro["type"], erro.get("ctx") or {}
    if tipo == "missing" or (tipo == "string_too_short" and contexto.get("min_length") == 1):
        return "campo obrigatório"
    if tipo == "string_too_long":
        return f"texto demasiado longo, o máximo são {contexto['max_length']} caracteres"
    if tipo == "string_too_short":
        return f"texto demasiado curto, o mínimo são {contexto['min_length']} caracteres"
    if tipo == "greater_than_equal":
        return f"o mínimo é {contexto['ge']}"
    if tipo == "greater_than":
        return f"tem de ser maior do que {contexto['gt']}"
    if tipo == "less_than_equal":
        return f"o máximo é {contexto['le']}"
    if tipo.startswith(("date", "time")):
        return "data ou hora inválida"
    if tipo.startswith(("int", "float", "decimal")):
        return "número inválido"
    return "valor inválido"


def traduzir_validacao(erros: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Mantém o formato do FastAPI (lista com loc, type e msg), com msg em português."""
    traduzidos = []
    for erro in erros:
        if erro["type"] == "value_error":
            # Validadores nossos (schemas.py): a mensagem já é em português.
            mensagem = erro["msg"].removeprefix("Value error, ")
        else:
            campo = next((str(p) for p in reversed(erro["loc"]) if isinstance(p, str)), "")
            mensagem = f"{CAMPOS.get(campo, campo)}: {_mensagem(erro)}."
        traduzidos.append({"type": erro["type"], "loc": list(erro["loc"]), "msg": mensagem})
    return traduzidos
