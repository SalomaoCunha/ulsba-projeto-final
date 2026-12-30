"""Trilho de auditoria (RNF04): quem alterou, criou ou consultou, e quando.

A tabela `auditoria` só aceita INSERT (trigger trg_auditoria_imutavel). As
alterações são gravadas na mesma transação da operação: ou ficam as duas, ou
nenhuma.
"""
import json
import logging
from typing import Any, Optional

import psycopg

logger = logging.getLogger(__name__)

# Abrir a mesma ficha várias vezes seguidas conta como uma só consulta.
INTERVALO_CONSULTA_MIN = 10


def _json(valores: Optional[dict[str, Any]]) -> Optional[str]:
    return None if valores is None else json.dumps(valores, default=str, ensure_ascii=False)


def auditar(
    conn, *, entidade: str, entidade_id: int, operacao: str, utilizador_id: int,
    antes: Optional[dict[str, Any]] = None, depois: Optional[dict[str, Any]] = None, motivo: Optional[str] = None,
) -> None:
    conn.execute(
        """
        INSERT INTO auditoria (entidade, entidade_id, operacao, utilizador_id, valores_anteriores, valores_novos, motivo)
        VALUES (%s, %s, %s::operacao_auditoria, %s, %s::jsonb, %s::jsonb, %s)
        """,
        (entidade, str(entidade_id), operacao, utilizador_id, _json(antes), _json(depois), motivo[:300] if motivo else None),
    )


def auditar_diferencas(
    conn, *, entidade: str, entidade_id: int, utilizador_id: int,
    antes: dict[str, Any], depois: dict[str, Any], motivo: Optional[str] = None,
) -> None:
    """Grava só os campos que mudaram; sem mudanças não grava nada."""
    mudou = [campo for campo in depois if antes.get(campo) != depois[campo]]
    if not mudou:
        return
    auditar(
        conn, entidade=entidade, entidade_id=entidade_id, operacao="UPDATE", utilizador_id=utilizador_id,
        antes={campo: antes.get(campo) for campo in mudou}, depois={campo: depois[campo] for campo in mudou},
        motivo=motivo,
    )


def registar_consulta(conn, *, entidade: str, entidade_id: int, utilizador_id: int) -> None:
    """Regista a abertura de uma ficha. Uma falha aqui nunca impede a consulta."""
    try:
        with conn.transaction():
            conn.execute(
                """
                INSERT INTO auditoria (entidade, entidade_id, operacao, utilizador_id)
                SELECT %s, %s, 'CONSULTA'::operacao_auditoria, %s
                WHERE NOT EXISTS (
                    SELECT 1 FROM auditoria
                    WHERE entidade = %s AND entidade_id = %s AND utilizador_id = %s
                      AND operacao = 'CONSULTA'::operacao_auditoria
                      AND instante > now() - make_interval(mins => %s)
                )
                """,
                (entidade, str(entidade_id), utilizador_id, entidade, str(entidade_id), utilizador_id,
                 INTERVALO_CONSULTA_MIN),
            )
    except psycopg.Error as erro:
        # Ex.: a migração 0015 (valor CONSULTA) ainda não foi aplicada.
        logger.warning("Consulta de %s %s não registada: %s", entidade, entidade_id, str(erro).split("\n", 1)[0])
