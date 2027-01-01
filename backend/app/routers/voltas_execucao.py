"""Voltas: registo da execução — horários reais da volta e das visitas,
cancelamento e retirada de visitas (com o replaneamento do resto da volta).

Todas as operações devolvem a ficha atualizada através de voltas.obter().
"""
from dataclasses import replace
import hashlib
import hmac
import json
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException

from app.db import get_conn
from app.routers.auth import get_current_user
from app.routers.voltas import obter
from app.schemas import VisitaCancelar, VisitaHorariosReaisAtualizar, VoltaHorariosReaisAtualizar
from app.services.horarios_volta import (
    VisitaAgendaItem,
    ajustar_por_atraso_saida,
    ajustar_por_atraso_visita,
    ajustar_por_retirada_visita,
    replanear_com_deslocacoes,
)
from app.services.permissoes_visitas import LEITURA_VOLTA_SQL, exigir_execucao_visita, exigir_execucao_volta
from app.services.voltas_comum import (
    LISBOA,
    auditar_horarios_reais,
    carregar_visitas_para_ajuste,
    commit_ou_erro,
    estimar_rota_volta,
    gravar_rota,
    hora_lisboa,
    limpar_rota,
    normalizar_dt,
    obter_fator_tempo_viagem,
    obter_hora_limite_beja,
    tratar_erro_bd,
    validar_horarios_reais_coerentes,
    validar_inicio_real_apos_deslocacao,
    validar_regresso_real_apos_deslocacao,
)

router = APIRouter(prefix="/voltas", tags=["voltas"])


def _conflitos_utente(linhas: list[dict], alteradas: list[VisitaAgendaItem]) -> list[str]:
    """Colisões entre visitas do mesmo utente dentro da volta, com os horários propostos."""
    if not alteradas:
        return []
    propostas = {item.visita_id: item for item in alteradas}
    intervalos = []
    for linha in linhas:
        if linha["estado"] not in ("PLANEADA", "EM_CURSO"):
            continue
        origem = propostas.get(linha["id"])
        inicio = origem.inicio_previsto if origem else linha["inicio_previsto"]
        fim = origem.fim_previsto if origem else linha["fim_previsto"]
        if inicio is not None and fim is not None:
            intervalos.append((linha, inicio, fim))
    conflitos = []
    for indice, (atual, inicio, fim) in enumerate(intervalos):
        for seguinte, inicio_seg, fim_seg in intervalos[indice + 1:]:
            if atual["utente_id"] == seguinte["utente_id"] and inicio < fim_seg and inicio_seg < fim:
                conflitos.append(
                    f"As visitas #{atual['id']} e #{seguinte['id']} de {atual['utente_nome']} ficam sobrepostas."
                )
    return conflitos


def _conflitos_recursos(conn, volta_id: int, novo_regresso) -> list[str]:
    """Conflitos de viatura, equipa e profissionais com o regresso proposto.

    São as mesmas regras que a BD aplica ao gravar (restrições EXCLUDE da
    migração 0001 e fn_validar_volta_atual da 0003). Verificá-las aqui permite
    mostrá-las na pré-visualização, em vez de só falharem na confirmação.
    """
    if novo_regresso is None:
        return []
    conflitos = []
    voltas = conn.execute(
        """
        SELECT * FROM (
            SELECT outra.id, outra.partida_prevista, outra.regresso_previsto,
                   (outra.estado IN ('CONFIRMADA', 'EM_CURSO') AND outra.viatura_id = v.viatura_id) AS mesma_viatura,
                   (outra.estado IN ('CONFIRMADA', 'EM_CURSO') AND outra.equipa_id = v.equipa_id) AS mesma_equipa,
                   EXISTS (
                       SELECT 1 FROM volta_profissional a
                       JOIN volta_profissional b ON b.profissional_id = a.profissional_id
                       WHERE a.volta_id = v.id AND b.volta_id = outra.id
                   ) AS mesmos_profissionais
            FROM volta v
            JOIN volta outra ON outra.id <> v.id
            WHERE v.id = %s
              AND outra.estado IN ('CONFIRMADA', 'EM_CURSO', 'CONCLUIDA')
              AND outra.partida_prevista < %s
              AND outra.regresso_previsto > v.partida_prevista
        ) sobrepostas
        WHERE mesma_viatura OR mesma_equipa OR mesmos_profissionais
        ORDER BY partida_prevista
        """,
        (volta_id, novo_regresso),
    ).fetchall()
    for outra in voltas:
        recursos = [
            nome for campo, nome in (
                ("mesma_viatura", "a viatura"), ("mesma_equipa", "a equipa"), ("mesmos_profissionais", "profissionais"),
            ) if outra[campo]
        ]
        conflitos.append(
            f"A Volta #{outra['id']} ({hora_lisboa(outra['partida_prevista'])}–{hora_lisboa(outra['regresso_previsto'])}) "
            f"partilha {' e '.join(recursos)} e fica sobreposta."
        )

    indisponibilidades = conn.execute(
        """
        SELECT i.inicio, i.fim
        FROM volta v JOIN viatura_indisponibilidade i ON i.viatura_id = v.viatura_id
        WHERE v.id = %s AND i.inicio < %s AND i.fim > v.partida_prevista
        ORDER BY i.inicio
        """,
        (volta_id, novo_regresso),
    ).fetchall()
    for bloqueio in indisponibilidades:
        conflitos.append(
            f"A viatura está indisponível a partir de {bloqueio['inicio'].astimezone(LISBOA).strftime('%d/%m %H:%M')}."
        )

    fora_da_equipa = conn.execute(
        """
        SELECT pr.nome
        FROM volta v
        JOIN volta_profissional vp ON vp.volta_id = v.id
        JOIN profissional pr ON pr.id = vp.profissional_id
        WHERE v.id = %s
          AND NOT EXISTS (
              SELECT 1 FROM equipa_membro em
              WHERE em.equipa_id = v.equipa_id AND em.profissional_id = vp.profissional_id
                AND em.valido_desde <= v.partida_prevista
                AND (em.valido_ate IS NULL OR em.valido_ate >= %s)
          )
        ORDER BY pr.nome
        """,
        (volta_id, novo_regresso),
    ).fetchall()
    for profissional in fora_da_equipa:
        conflitos.append(f"{profissional['nome']} não pertence à equipa durante todo o horário proposto.")
    return conflitos


def _preparar_previsao(
    conn, volta_id: int, alteradas: list[VisitaAgendaItem], regresso, compromete: bool, aviso: Optional[str], token: str
) -> dict:
    """Proposta mostrada ao coordenador antes de gravar (RF47). Não escreve nada."""
    linhas = conn.execute(
        """
        SELECT vis.id, vis.utente_id, u.nome AS utente_nome, vis.estado, vis.inicio_previsto, vis.fim_previsto
        FROM visita vis
        JOIN paragem p ON p.id = vis.paragem_id
        JOIN utente u ON u.id = vis.utente_id
        WHERE p.volta_id = %s
        """,
        (volta_id,),
    ).fetchall()
    atuais = {linha["id"]: linha for linha in linhas}
    visitas_alteradas = []
    for item in alteradas:
        atual = atuais.get(item.visita_id) or {}
        visitas_alteradas.append({
            "visita_id": item.visita_id,
            "utente_nome": atual.get("utente_nome"),
            "inicio_atual": atual.get("inicio_previsto"),
            "fim_atual": atual.get("fim_previsto"),
            "inicio_previsto": item.inicio_previsto,
            "fim_previsto": item.fim_previsto,
        })
    return {
        "visitas_alteradas": visitas_alteradas,
        "regresso_previsto": regresso,
        "compromete_regresso_beja": compromete,
        "aviso_regresso_beja": aviso,
        "conflitos": _conflitos_utente(linhas, alteradas) + _conflitos_recursos(conn, volta_id, regresso),
        "token_previsao": token,
    }


def _exigir_previsao_atual(token_recebido: Optional[str], previsao: dict) -> None:
    """Só deixa gravar a proposta que o coordenador viu, e sem conflitos."""
    if not token_recebido or not hmac.compare_digest(token_recebido.encode(), previsao["token_previsao"].encode()):
        raise HTTPException(
            status_code=409,
            detail="A agenda mudou desde a pré-visualização. Volte a calcular os horários antes de confirmar.",
        )
    if previsao["conflitos"]:
        raise HTTPException(status_code=409, detail=" ".join(previsao["conflitos"]))


def _token_previsao(volta: dict, visitas: list[VisitaAgendaItem], pedido: dict) -> str:
    estado = {
        "volta": {campo: volta.get(campo) for campo in ("id", "estado", "partida_prevista", "regresso_previsto", "partida_real", "regresso_real")},
        "visitas": [
            {campo: getattr(visita, campo) for campo in ("visita_id", "paragem_ordem", "estado", "inicio_previsto", "fim_previsto", "inicio_real", "fim_real")}
            for visita in visitas
        ],
        "pedido": pedido,
    }
    conteudo = json.dumps(estado, sort_keys=True, default=str, separators=(",", ":")).encode("utf-8")
    return hashlib.sha256(conteudo).hexdigest()


@router.put("/{volta_id}/horarios-reais")
def registar_horarios_reais_volta(
    volta_id: int,
    dados: VoltaHorariosReaisAtualizar,
    conn=Depends(get_conn, scope="function"),
    utilizador: dict = Depends(get_current_user),
):
    # Regista a hora real de saída e/ou de regresso da volta. Registar a
    # saída real tardia desencadeia o ajuste em cascata de todas as visitas
    # ainda planeadas (via ajustar_por_atraso_saida) e, se a volta ainda só
    # estava CONFIRMADA, transita-a automaticamente para EM_CURSO — o
    # mesmo pedido que regista a saída real já é o "arranque" da volta, sem
    # precisar de um passo explícito separado.
    exigir_execucao_volta(conn, utilizador, volta_id)

    if dados.partida_real is None and dados.regresso_real is None:
        raise HTTPException(
            status_code=400,
            detail="Indique pelo menos a hora de saída real ou a hora de regresso real.",
        )

    volta = conn.execute(
        """
        SELECT id, data, estado, partida_prevista, regresso_previsto, partida_real, regresso_real
        FROM volta
        WHERE id = %s FOR UPDATE
        """,
        (volta_id,),
    ).fetchone()

    if volta is None:
        raise HTTPException(status_code=404, detail="Volta não encontrada")

    if volta["estado"] not in ("CONFIRMADA", "EM_CURSO"):
        raise HTTPException(
            status_code=400,
            detail=f"Só é possível registar horários reais em voltas confirmadas ou em curso (estado atual: {volta['estado']}).",
        )

    # Campos não enviados no pedido mantêm o valor já gravado (permite
    # atualizar só a saída, só o regresso, ou os dois).
    nova_partida_real = normalizar_dt(dados.partida_real if dados.partida_real is not None else volta["partida_real"])
    novo_regresso_real = normalizar_dt(dados.regresso_real if dados.regresso_real is not None else volta["regresso_real"])

    if novo_regresso_real is not None and nova_partida_real is None:
        raise HTTPException(400, "Registe a saída real antes do regresso real.")
    if nova_partida_real is not None and novo_regresso_real is not None and novo_regresso_real < nova_partida_real:
        raise HTTPException(
            status_code=400,
            detail="O regresso real não pode ser anterior à saída real.",
        )

    # A saída/regresso reais não podem deixar de fora horas reais já registadas
    # nas visitas (ex.: saída às 10:40 com uma visita começada às 10:23).
    visitas_volta = carregar_visitas_para_ajuste(volta_id, conn)
    token_proposta = _token_previsao(volta, visitas_volta, {"partida_real": dados.partida_real, "regresso_real": dados.regresso_real})
    validar_horarios_reais_coerentes(
        partida_real=nova_partida_real,
        regresso_real=novo_regresso_real,
        visitas=visitas_volta,
    )
    # O regresso tem de dar tempo para a deslocação da última visita até Beja.
    if dados.regresso_real is not None:
        validar_regresso_real_apos_deslocacao(
            conn,
            volta_id=volta_id,
            visitas=visitas_volta,
            novo_regresso_real=novo_regresso_real,
        )

    hora_limite_beja = obter_hora_limite_beja(conn)
    novo_regresso_previsto = volta["regresso_previsto"]
    ajuste = None

    if dados.partida_real is not None and volta["partida_prevista"] is not None:
        visitas = carregar_visitas_para_ajuste(volta_id, conn)
        try:
            ajuste = ajustar_por_atraso_saida(
                data_volta=volta["data"],
                partida_prevista=volta["partida_prevista"],
                regresso_previsto=volta["regresso_previsto"],
                partida_real_anterior=volta["partida_real"],
                nova_partida_real=dados.partida_real,
                visitas=visitas,
                hora_limite_beja=hora_limite_beja,
            )
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

        novo_regresso_previsto = ajuste.novo_regresso_previsto

    previsao = _preparar_previsao(
        conn,
        volta_id,
        ajuste.visitas_ajustadas if ajuste else [],
        novo_regresso_previsto,
        bool(ajuste and ajuste.compromete_regresso_beja),
        ajuste.aviso_regresso_beja if ajuste else None,
        token_proposta,
    )
    if not dados.confirmar:
        return previsao
    _exigir_previsao_atual(dados.token_previsao, previsao)

    if ajuste is not None and ajuste.visitas_ajustadas:
        # Atualiza por ordem inversa para nunca provocar sobreposição transitória no trigger de participantes.
        # Ao avançar os horários previstos um a um na ordem normal (primeiro a visita mais antiga), existiria
        # um instante em que essa visita já teria o novo horário (mais tarde) enquanto a visita seguinte ainda
        # teria o horário antigo — uma sobreposição momentânea que o trigger de validação poderia apanhar
        # indevidamente. Atualizando de trás para a frente, a visita mais tardia muda primeiro para um horário
        # que já não colide com nenhuma outra, e cada UPDATE seguinte nunca cria sobreposição com o que já foi
        # atualizado.
        # Ao corrigir a saída para mais cedo o delta é negativo e as visitas
        # recuam: aí a ordem segura é a inversa (primeiro a mais antiga), pela
        # mesma razão.
        ordem = reversed(ajuste.visitas_ajustadas) if ajuste.atraso_aplicado_min > 0 else ajuste.visitas_ajustadas
        with tratar_erro_bd(conn):
            for v_ajustada in ordem:
                conn.execute(
                    """
                    UPDATE visita
                    SET inicio_previsto = %s,
                        fim_previsto = %s
                    WHERE id = %s
                    """,
                    (v_ajustada.inicio_previsto, v_ajustada.fim_previsto, v_ajustada.visita_id),
                )

    # Transição automática CONFIRMADA -> EM_CURSO: registar uma saída real
    # é, por si só, a confirmação de que a volta já começou.
    novo_estado = volta["estado"]
    if volta["estado"] == "CONFIRMADA" and nova_partida_real is not None:
        novo_estado = "EM_CURSO"

    with tratar_erro_bd(conn):
        conn.execute(
            """
            UPDATE volta
            SET partida_real = %s,
                regresso_real = %s,
                regresso_previsto = %s,
                estado = %s
            WHERE id = %s
            """,
            (nova_partida_real, novo_regresso_real, novo_regresso_previsto, novo_estado, volta_id),
        )
        auditar_horarios_reais(conn, "volta", volta_id, utilizador["id"],
                               volta["partida_real"], volta["regresso_real"], nova_partida_real, novo_regresso_real)
        commit_ou_erro(conn)

    return obter(volta_id, conn, utilizador)


def _validar_fim_antes_da_visita_seguinte(visitas: list[VisitaAgendaItem], visita_id: int, fim_real) -> None:
    # Ao corrigir o fim de uma visita, a seguinte pode já ter começado.
    indice = next((i for i, v in enumerate(visitas) if v.visita_id == visita_id), None)
    if indice is None:
        return
    inicios = [v.inicio_real for v in visitas[indice + 1:] if v.inicio_real is not None and v.estado != "CANCELADA"]
    if inicios and normalizar_dt(fim_real) > min(inicios):
        raise HTTPException(
            400, f"A visita seguinte começou às {hora_lisboa(min(inicios))}: o fim desta não pode ser depois dessa hora."
        )


@router.put("/{volta_id}/visitas/{visita_id}/horarios-reais")
def registar_horarios_reais_visita(
    volta_id: int,
    visita_id: int,
    dados: VisitaHorariosReaisAtualizar,
    conn=Depends(get_conn, scope="function"),
    utilizador: dict = Depends(get_current_user),
):
    # Regista o início e/ou fim real de uma visita concreta e propaga o
    # atraso daí resultante para as visitas seguintes da mesma volta (via
    # ajustar_por_atraso_visita). Também trata, nesta única chamada, a
    # transição de estado da visita (PLANEADA -> EM_CURSO -> CONCLUIDA) e a
    # exigência de participantes mínimos antes de poder concluir.
    exigir_execucao_visita(conn, utilizador, visita_id, volta_id=volta_id)

    if dados.inicio_real is None and dados.fim_real is None:
        raise HTTPException(
            status_code=400,
            detail="Indique pelo menos o início real ou o fim real da visita.",
        )

    volta = conn.execute(
        """
        SELECT id, data, estado, partida_prevista, regresso_previsto, partida_real, regresso_real
        FROM volta
        WHERE id = %s FOR UPDATE
        """,
        (volta_id,),
    ).fetchone()

    if volta is None:
        raise HTTPException(status_code=404, detail="Volta não encontrada")

    if volta["estado"] not in ("CONFIRMADA", "EM_CURSO"):
        raise HTTPException(
            status_code=400,
            detail=f"Só é possível registar horários reais em voltas confirmadas ou em curso (estado atual: {volta['estado']}).",
        )

    exigir_execucao_visita(conn, utilizador, visita_id, volta_id=volta_id)
    visitas = carregar_visitas_para_ajuste(volta_id, conn)
    token_proposta = _token_previsao(volta, visitas, {"inicio_real": dados.inicio_real, "fim_real": dados.fim_real, "visita_id": visita_id})
    alvo = next((v for v in visitas if v.visita_id == visita_id), None)
    if alvo is None:
        raise HTTPException(status_code=404, detail="Visita não encontrada nesta volta")

    if alvo.estado == "CANCELADA":
        raise HTTPException(status_code=400, detail="Não é possível registar horários reais numa visita cancelada.")

    # Confere os novos horários desta visita com a saída/regresso reais da volta.
    validar_horarios_reais_coerentes(
        partida_real=volta["partida_real"],
        regresso_real=volta["regresso_real"],
        visitas=[
            replace(
                alvo,
                inicio_real=dados.inicio_real if dados.inicio_real is not None else alvo.inicio_real,
                fim_real=dados.fim_real if dados.fim_real is not None else alvo.fim_real,
            )
        ],
    )

    if dados.inicio_real is not None:
        validar_inicio_real_apos_deslocacao(
            conn,
            volta_id=volta_id,
            partida_real=volta["partida_real"],
            visitas=visitas,
            visita_id=visita_id,
            novo_inicio_real=dados.inicio_real,
        )

    if dados.fim_real is not None:
        _validar_fim_antes_da_visita_seguinte(visitas, visita_id, dados.fim_real)

    hora_limite_beja = obter_hora_limite_beja(conn)

    try:
        ajuste = ajustar_por_atraso_visita(
            data_volta=volta["data"],
            regresso_previsto=volta["regresso_previsto"],
            visita_id=visita_id,
            novo_inicio_real=dados.inicio_real,
            novo_fim_real=dados.fim_real,
            visitas=visitas,
            hora_limite_beja=hora_limite_beja,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    previsao = _preparar_previsao(
        conn,
        volta_id,
        ajuste.visitas_ajustadas,
        ajuste.novo_regresso_previsto,
        ajuste.compromete_regresso_beja,
        ajuste.aviso_regresso_beja,
        token_proposta,
    )
    if not dados.confirmar:
        return previsao
    _exigir_previsao_atual(dados.token_previsao, previsao)

    with tratar_erro_bd(conn):
        # Mesma ordem segura do registo da saída: de trás para a frente quando
        # atrasam, da primeira para a última quando recuam.
        ordem = reversed(ajuste.visitas_ajustadas) if ajuste.atraso_aplicado_min > 0 else ajuste.visitas_ajustadas
        for v_ajustada in ordem:
            conn.execute(
                """
                UPDATE visita
                SET inicio_previsto = %s,
                    fim_previsto = %s
                WHERE id = %s
                """,
                (v_ajustada.inicio_previsto, v_ajustada.fim_previsto, v_ajustada.visita_id),
            )

        novo_inicio_real = normalizar_dt(dados.inicio_real if dados.inicio_real is not None else alvo.inicio_real)
        novo_fim_real = normalizar_dt(dados.fim_real if dados.fim_real is not None else alvo.fim_real)
        novo_estado = alvo.estado

        if novo_fim_real is not None:
            # Garante a integridade da migração 0003: só passa a CONCLUIDA se houver participantes.
            part_count = conn.execute(
                "SELECT count(*) AS total FROM visita_participante WHERE visita_id = %s",
                (visita_id,),
            ).fetchone()["total"]

            if part_count == 0:
                # Mantém a regra do modelo atual: na ausência de participantes
                # individualizados, o registo de fim confirma a tripulação
                # escalada como equipa executante. Se já há participantes,
                # estes são preservados e não alargados à restante equipa.
                conn.execute("""
                    INSERT INTO visita_participante (visita_id, profissional_id)
                    SELECT %s, vp.profissional_id FROM volta_profissional vp
                    WHERE vp.volta_id = %s
                    ON CONFLICT DO NOTHING
                """, (visita_id, volta_id))
                part_count = conn.execute(
                    "SELECT count(*) AS total FROM visita_participante WHERE visita_id = %s",
                    (visita_id,),
                ).fetchone()["total"]
                if part_count == 0:
                    # Volta sem profissionais escalados: a BD (ck_participacao_minima)
                    # recusaria a conclusão com um erro genérico.
                    conn.rollback()
                    raise HTTPException(
                        status_code=409,
                        detail="A volta não tem profissionais escalados; registe a escala da volta antes de concluir a visita.",
                    )
            novo_estado = "CONCLUIDA"

        elif novo_inicio_real is not None and novo_estado == "PLANEADA":
            # Só o início real foi registado (ainda sem fim) — a visita passa a
            # EM_CURSO; ck_participacao_minima só se aplica a CONCLUIDA, por
            # isso aqui não é preciso garantir participantes já.
            novo_estado = "EM_CURSO"

        conn.execute(
            """
            UPDATE visita
            SET inicio_real = %s,
                fim_real = %s,
                estado = %s
            WHERE id = %s
            """,
            (novo_inicio_real, novo_fim_real, novo_estado, visita_id),
        )

        # Começar uma visita também é o arranque da volta, mesmo sem a saída
        # real registada (como em registar_horarios_reais_volta).
        if volta["estado"] == "CONFIRMADA":
            conn.execute("UPDATE volta SET estado = 'EM_CURSO' WHERE id = %s", (volta_id,))

        # Propaga o novo regresso previsto da volta só se o atraso desta visita
        # efetivamente o alterou (atraso zero deixa o regresso previsto intacto).
        if ajuste.novo_regresso_previsto != volta["regresso_previsto"]:
            conn.execute(
                "UPDATE volta SET regresso_previsto = %s WHERE id = %s",
                (ajuste.novo_regresso_previsto, volta_id),
            )

        auditar_horarios_reais(conn, "visita", visita_id, utilizador["id"],
                               alvo.inicio_real, alvo.fim_real, novo_inicio_real, novo_fim_real)
        commit_ou_erro(conn)

    return obter(volta_id, conn, utilizador)


@router.put("/{volta_id}/visitas/{visita_id}/cancelar")
def cancelar_visita(
    volta_id: int,
    visita_id: int,
    dados: VisitaCancelar,
    conn=Depends(get_conn, scope="function"),
    utilizador: dict = Depends(get_current_user),
):
    # Cancela uma visita individual (não a volta toda) com motivo
    # obrigatório — não ajusta horários de outras visitas: uma visita
    # cancelada simplesmente deixa de contar para os cálculos do resumo
    # (ver calcular_resumo_volta, que ignora visitas CANCELADA).
    ambito = "" if utilizador["vista_geral"] else f" AND {LEITURA_VOLTA_SQL}"
    parametros = [volta_id]
    if not utilizador["vista_geral"]:
        parametros.extend([utilizador["id"], utilizador["id"]])
    if conn.execute(f"SELECT id FROM volta v WHERE v.id = %s {ambito} FOR UPDATE OF v", parametros).fetchone() is None:
        raise HTTPException(404, "Volta não encontrada.")
    visita = conn.execute(
        """
        SELECT vis.id, vis.estado
        FROM visita vis
        JOIN paragem p ON p.id = vis.paragem_id
        WHERE p.volta_id = %s AND vis.id = %s
        """,
        (volta_id, visita_id),
    ).fetchone()
    if visita is None:
        raise HTTPException(status_code=404, detail="Visita não encontrada nesta volta")
    if visita["estado"] in ("CONCLUIDA", "CANCELADA"):
        raise HTTPException(
            status_code=400,
            detail="Só é possível cancelar uma visita planeada ou em curso",
        )
    if not dados.motivo.strip():
        raise HTTPException(status_code=400, detail="Indica o motivo do cancelamento")

    conn.execute(
        "UPDATE visita SET estado = 'CANCELADA', motivo_cancelamento = %s WHERE id = %s",
        (dados.motivo.strip(), visita_id),
    )
    # fn_validar_volta_atual (trigger DEFERRABLE, migração 0003) exige pelo
    # menos uma visita não cancelada numa volta CONFIRMADA/EM_CURSO/CONCLUIDA
    # — cancelar a última visita ativa dessas volta só é detetado aqui, no
    # commit, daí usar o mesmo commit_ou_erro das outras transições de estado.
    commit_ou_erro(conn)

    return obter(volta_id, conn, utilizador)

@router.post("/{volta_id}/visitas/{visita_id}/retirar")
def retirar_visita(
    volta_id: int,
    visita_id: int,
    conn=Depends(get_conn, scope="function"),
    utilizador: dict = Depends(get_current_user),
):
    # Retira uma visita ainda por iniciar da volta, para ajustar o regresso
    # a Beja (feedback da Prof. Teresa). Ao contrário de cancelar, a visita
    # não fica como "não realizada": volta a PENDENTE (sem paragem nem
    # equipa, RF23) e o utente fica de novo por agendar noutra volta/dia.
    # O horário das visitas seguintes é refeito pela rota que sobra (Base ->
    # paragens restantes -> Base, por estrada); as anteriores mantêm a hora já
    # combinada. Sem rota, as seguintes avançam só a duração da visita.
    ambito = "" if utilizador["vista_geral"] else f" AND {LEITURA_VOLTA_SQL}"
    parametros = [volta_id]
    if not utilizador["vista_geral"]:
        parametros.extend([utilizador["id"], utilizador["id"]])
    volta = conn.execute(
        f"""
        SELECT v.id, v.estado, v.partida_prevista, v.partida_real, v.regresso_previsto
        FROM volta v WHERE v.id = %s {ambito} FOR UPDATE OF v
        """,
        parametros,
    ).fetchone()
    if volta is None:
        raise HTTPException(404, "Volta não encontrada.")
    if volta["estado"] not in ("RASCUNHO", "CONFIRMADA", "EM_CURSO"):
        raise HTTPException(409, "Só é possível retirar visitas de uma volta ainda não concluída nem cancelada.")

    linhas = conn.execute(
        """
        SELECT vis.id, vis.estado, vis.inicio_previsto, vis.fim_previsto,
               vis.inicio_real, vis.fim_real, vis.paragem_id,
               p.ordem, p.local_id
        FROM visita vis
        JOIN paragem p ON p.id = vis.paragem_id
        WHERE p.volta_id = %s
        ORDER BY p.ordem, vis.inicio_previsto, vis.id
        """,
        (volta_id,),
    ).fetchall()
    alvo = next((l for l in linhas if l["id"] == visita_id), None)
    if alvo is None:
        raise HTTPException(404, "Visita não encontrada nesta volta.")
    if alvo["estado"] != "PLANEADA" or alvo["inicio_real"] is not None:
        raise HTTPException(409, "Só é possível retirar visitas planeadas que ainda não começaram.")
    ativas = [l for l in linhas if l["estado"] != "CANCELADA"]
    if len(ativas) <= 1:
        raise HTTPException(409, "É a única visita da volta: cancele a volta em vez de retirar a visita.")

    visitas = [
        VisitaAgendaItem(
            visita_id=l["id"], paragem_ordem=l["ordem"], estado=l["estado"],
            inicio_previsto=l["inicio_previsto"], fim_previsto=l["fim_previsto"],
            inicio_real=l["inicio_real"], fim_real=l["fim_real"],
        )
        for l in linhas
    ]

    # Paragens que continuam a ser visitadas, pela ordem (sem a visita retirada).
    grupos: dict[int, list[VisitaAgendaItem]] = {}
    locais: dict[int, int] = {}
    for l, v in zip(linhas, visitas):
        if l["id"] != visita_id and l["estado"] != "CANCELADA":
            grupos.setdefault(l["paragem_id"], []).append(v)
            locais[l["paragem_id"]] = l["local_id"]

    partida = volta["partida_real"] or volta["partida_prevista"]
    rota = estimar_rota_volta(conn, [locais[pid] for pid in grupos]) if partida else None
    tempos_viagem_min: Optional[list[int]] = None
    if rota is not None:
        fator = obter_fator_tempo_viagem(conn)
        tempos_viagem_min = [round(t["duracao_min"] * fator) for t in rota["trocos"]]
        ajustadas, regresso = replanear_com_deslocacoes(
            partida=partida, paragens=list(grupos.values()), tempos_viagem_min=tempos_viagem_min,
            manter={l["id"] for l in linhas[:linhas.index(alvo)]},
        )
    else:
        ajustadas, libertado = ajustar_por_retirada_visita(visitas=visitas, visita_id=visita_id)
        regresso = volta["regresso_previsto"] - libertado if volta["regresso_previsto"] else None

    with tratar_erro_bd(conn):
        conn.execute(
            """
            UPDATE visita
            SET estado = 'PENDENTE', paragem_id = NULL, equipa_executante_id = NULL,
                inicio_previsto = NULL, fim_previsto = NULL
            WHERE id = %s
            """,
            (visita_id,),
        )
        conn.execute(
            """
            INSERT INTO auditoria (entidade, entidade_id, operacao, utilizador_id,
                                   valores_anteriores, valores_novos, motivo)
            VALUES ('visita', %s, 'UPDATE', %s,
                    jsonb_build_object('estado', 'PLANEADA', 'volta_id', %s::integer, 'paragem_id', %s::integer,
                                       'inicio_previsto', %s::timestamptz, 'fim_previsto', %s::timestamptz),
                    jsonb_build_object('estado', 'PENDENTE'),
                    'Retirada da volta para ajustar o regresso a Beja')
            """,
            (str(visita_id), utilizador["id"], volta_id, alvo["paragem_id"],
             alvo["inicio_previsto"], alvo["fim_previsto"]),
        )
        if not any(l["paragem_id"] == alvo["paragem_id"] and l["id"] != visita_id for l in linhas):
            # Paragem sem nenhuma visita (nem cancelada): deixa de existir.
            conn.execute("DELETE FROM paragem WHERE id = %s", (alvo["paragem_id"],))
        for v in ajustadas:
            conn.execute(
                "UPDATE visita SET inicio_previsto = %s, fim_previsto = %s WHERE id = %s",
                (v.inicio_previsto, v.fim_previsto, v.visita_id),
            )
        if regresso is not None:
            conn.execute("UPDATE volta SET regresso_previsto = %s WHERE id = %s", (regresso, volta_id))
        if rota is not None:
            # A volta passa a ter a distância, a deslocação e o percurso da rota que sobra.
            gravar_rota(conn, volta_id, list(grupos), rota, sum(tempos_viagem_min))
        else:
            limpar_rota(conn, volta_id)
        commit_ou_erro(conn)

    return obter(volta_id, conn, utilizador)
