"""Permissões de execução: identidade autenticada e escala histórica, não vista geral.

As expressões SQL usam os aliases vis (visita) e v (volta), exclusivamente
em queries internas. Os valores do utilizador são sempre parametrizados.
"""
import os

from fastapi import HTTPException

PERFIL_EXECUCAO = "PROFISSIONAL_SAUDE"

# TEMPORÁRIO — enquanto os perfis/roles não estão definidos (card "Perfis" no
# Trello), qualquer utilizador autenticado pode registar ocorrências e
# horários reais, para se poder testar com a conta de teste. Continuam a
# aplicar-se as regras de estado (visita cancelada, volta em rascunho, ...)
# e o âmbito de leitura. Para reativar a restrição ao perfil
# PROFISSIONAL_SAUDE escalado: EXIGIR_PERMISSOES_EXECUCAO=1.
EXIGIR_PERMISSOES_EXECUCAO = os.getenv("EXIGIR_PERMISSOES_EXECUCAO", "0") == "1"

# Se há participantes efetivos, são a fonte autoritativa. Antes do primeiro
# registo, usa-se a escala da volta (não os membros atuais da equipa).
_MEMBRO_VISITA_SQL = """
EXISTS (
    SELECT 1 FROM profissional pr
    WHERE pr.utilizador_id = %s AND pr.ativo
      AND (
        EXISTS (SELECT 1 FROM visita_participante vp
                WHERE vp.visita_id = vis.id AND vp.profissional_id = pr.id)
        OR (
          vis.estado IN ('PLANEADA', 'EM_CURSO')
          AND NOT EXISTS (SELECT 1 FROM visita_participante vp WHERE vp.visita_id = vis.id)
          AND COALESCE(vis.equipa_executante_id, v.equipa_id) = v.equipa_id
          AND EXISTS (SELECT 1 FROM volta_profissional ep
                      WHERE ep.volta_id = v.id AND ep.profissional_id = pr.id)
        )
      )
)
"""
_MEMBRO_VOLTA_SQL = """
EXISTS (SELECT 1 FROM volta_profissional vp
        JOIN profissional pr ON pr.id = vp.profissional_id
        WHERE vp.volta_id = v.id AND pr.utilizador_id = %s AND pr.ativo)
"""
# Expressões usadas para autorizar escritas. Com a restrição desligada passam
# a ser sempre verdadeiras, mantendo um único placeholder (o id do
# utilizador) para não alterar a ordem dos parâmetros nas queries.
_SEMPRE_MEMBRO_SQL = "(%s::integer IS NOT NULL)"
MEMBRO_VISITA_SQL = _MEMBRO_VISITA_SQL if EXIGIR_PERMISSOES_EXECUCAO else _SEMPRE_MEMBRO_SQL
MEMBRO_VOLTA_SQL = _MEMBRO_VOLTA_SQL if EXIGIR_PERMISSOES_EXECUCAO else _SEMPRE_MEMBRO_SQL

# O âmbito de leitura inclui a equipa atual e a escala/participação histórica.
# Usa sempre a escala real, mesmo com a restrição de escrita desligada.
LEITURA_VISITA_SQL = f"""({_MEMBRO_VISITA_SQL} OR EXISTS (
    SELECT 1 FROM profissional pr JOIN equipa_membro em ON em.profissional_id = pr.id
    WHERE pr.utilizador_id = %s AND pr.ativo AND em.valido_desde <= now()
      AND (em.valido_ate IS NULL OR em.valido_ate > now())
      AND em.equipa_id = COALESCE(vis.equipa_executante_id, v.equipa_id)
))"""
LEITURA_VOLTA_SQL = f"""({_MEMBRO_VOLTA_SQL} OR EXISTS (
    SELECT 1 FROM profissional pr JOIN equipa_membro em ON em.profissional_id = pr.id
    WHERE pr.utilizador_id = %s AND pr.ativo AND em.valido_desde <= now()
      AND (em.valido_ate IS NULL OR em.valido_ate > now()) AND em.equipa_id = v.equipa_id
))"""

# Ocorrências podem ser acrescentadas também após conclusão, mas não numa
# visita cancelada nem numa volta em rascunho. Horários só durante execução; os
# de uma visita concluída podem ser corrigidos até a volta ser concluída.
ESTADO_OCORRENCIA_SQL = "vis.estado IN ('PLANEADA','EM_CURSO','CONCLUIDA') AND v.estado IN ('CONFIRMADA','EM_CURSO','CONCLUIDA')"
ESTADO_HORARIOS_SQL = "vis.estado IN ('PLANEADA','EM_CURSO','CONCLUIDA') AND v.estado IN ('CONFIRMADA','EM_CURSO')"


def parametros_permissao(utilizador):
    perfil_permitido = utilizador["perfil"] == PERFIL_EXECUCAO or not EXIGIR_PERMISSOES_EXECUCAO
    return (perfil_permitido, utilizador["id"])


def exigir_perfil_execucao(utilizador):
    if EXIGIR_PERMISSOES_EXECUCAO and utilizador["perfil"] != PERFIL_EXECUCAO:
        raise HTTPException(403, "Apenas os profissionais de saúde da execução podem efetuar este registo.")


def exigir_execucao_visita(conn, utilizador, visita_id, *, volta_id=None, ocorrencia=False):
    exigir_perfil_execucao(utilizador)
    estado_sql = ESTADO_OCORRENCIA_SQL if ocorrencia else ESTADO_HORARIOS_SQL
    linha = conn.execute(f"""
        SELECT {MEMBRO_VISITA_SQL} AS membro, ({estado_sql}) AS estado_permite
        FROM visita vis JOIN paragem pa ON pa.id = vis.paragem_id
        JOIN volta v ON v.id = pa.volta_id
        WHERE vis.id = %s AND (%s::integer IS NULL OR v.id = %s)
        FOR UPDATE OF v
    """, (utilizador["id"], visita_id, volta_id, volta_id)).fetchone()
    if linha is None:
        raise HTTPException(404, "Visita não encontrada ou não associada a esta volta.")
    if not linha["membro"]:
        raise HTTPException(403, "Não pertence aos profissionais responsáveis pela execução desta visita.")
    if not linha["estado_permite"]:
        raise HTTPException(409, "O estado da visita ou da volta não permite este registo.")


def exigir_execucao_volta(conn, utilizador, volta_id):
    exigir_perfil_execucao(utilizador)
    linha = conn.execute(f"""
        SELECT {MEMBRO_VOLTA_SQL} AS membro
        FROM volta v WHERE v.id = %s FOR UPDATE OF v
    """, (utilizador["id"], volta_id)).fetchone()
    if linha is None:
        raise HTTPException(404, "Volta não encontrada.")
    if not linha["membro"]:
        raise HTTPException(403, "Não está escalado nesta volta.")
