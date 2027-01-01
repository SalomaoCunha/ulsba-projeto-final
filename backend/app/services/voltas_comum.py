"""Funções partilhadas pelos routers de voltas (voltas.py e voltas_execucao.py).

Parâmetros de sistema (hora-limite de Beja, fator do tempo de viagem), rota por
estrada, carregamento das visitas para os ajustes de horário, validação da
viatura, mensagens de conflito e o commit explícito com erro devolvido ao cliente.
"""
import json
import logging
from contextlib import contextmanager
from datetime import date, datetime, time, timedelta
from typing import Optional
from zoneinfo import ZoneInfo

import psycopg
from fastapi import HTTPException

from app.services.erros_bd import traduzir_erro
from app.services.horarios_volta import HORA_LIMITE_BEJA_PADRAO, VisitaAgendaItem, _garantir_tz
from app.services.rotas_ors import RotaIndisponivel, calcular_rota

logger = logging.getLogger(__name__)

LISBOA = ZoneInfo("Europe/Lisbon")
DURACAO_VISITA_PADRAO_MIN = 30
# O ORS é conservador nas estradas nacionais (ex.: Beja -> Serpa, 33 min no
# ORS contra ~22 min reais, por assumir ~60 km/h na IP8). Hipótese de
# trabalho até validar com a ULSBA: multiplicar o tempo do ORS por 0,7.
# Configurável em parametro_sistema (chave FATOR_TEMPO_VIAGEM).
FATOR_TEMPO_VIAGEM_PADRAO = 0.7


def normalizar_dt(dt: Optional[datetime]) -> Optional[datetime]:
    return _garantir_tz(dt) if dt is not None else None


@contextmanager
def tratar_erro_bd(conn):
    try:
        yield
    except psycopg.Error as erro:
        conn.rollback()
        codigo, mensagem = traduzir_erro(erro)
        raise HTTPException(status_code=codigo, detail=mensagem) from erro


def auditar_horarios_reais(conn, entidade, entidade_id, utilizador_id, inicio_anterior, fim_anterior, inicio_novo, fim_novo):
    campos = ("partida_real", "regresso_real") if entidade == "volta" else ("inicio_real", "fim_real")
    conn.execute("""
        INSERT INTO auditoria (entidade, entidade_id, operacao, utilizador_id,
                               valores_anteriores, valores_novos, motivo)
        VALUES (%s, %s, 'UPDATE', %s,
                jsonb_build_object(%s::text, %s::timestamptz, %s::text, %s::timestamptz),
                jsonb_build_object(%s::text, %s::timestamptz, %s::text, %s::timestamptz),
                'Registo de horários reais')
    """, (entidade, str(entidade_id), utilizador_id,
          campos[0], inicio_anterior, campos[1], fim_anterior,
          campos[0], inicio_novo, campos[1], fim_novo))


def obter_hora_limite_beja(conn) -> time:
    # Hora-limite de regresso a Beja (RF19/RF39) é um parâmetro de sistema
    # configurável, não uma constante fixa no código. parametro_sistema
    # guarda histórico de valores (várias linhas com valido_desde
    # diferentes); por isso filtra-se por "valido_desde <= now()" e
    # escolhe-se o mais recente (valido_desde DESC) — o valor em vigor
    # agora, não todo o histórico. 'HORARIO_FIM_VISITAS' é um nome de chave
    # legado que ainda pode existir em bases de dados mais antigas; a
    # ordenação por CASE garante que, se ambas as chaves existirem,
    # 'HORA_LIMITE_REGRESSO_BEJA' (o nome atual) tem sempre prioridade.
    row = conn.execute(
        """
        SELECT valor
        FROM parametro_sistema
        WHERE chave IN ('HORA_LIMITE_REGRESSO_BEJA', 'HORARIO_FIM_VISITAS')
          AND valido_desde <= now()
        ORDER BY CASE WHEN chave = 'HORA_LIMITE_REGRESSO_BEJA' THEN 0 ELSE 1 END,
                 valido_desde DESC
        LIMIT 1
        """
    ).fetchone()

    if row and row.get("valor"):
        try:
            partes = str(row["valor"]).strip().split(":")
            return time(int(partes[0]), int(partes[1]))
        except (ValueError, IndexError):
            # Valor gravado em formato inesperado (não "HH:MM") — cai para o
            # padrão em vez de rebentar o pedido inteiro por um parâmetro
            # mal configurado.
            pass

    return HORA_LIMITE_BEJA_PADRAO


def obter_fator_tempo_viagem(conn) -> float:
    # Mesmo padrão da hora-limite: valor em vigor (o mais recente já válido),
    # com o padrão se não existir ou estiver mal configurado.
    row = conn.execute(
        """
        SELECT valor
        FROM parametro_sistema
        WHERE chave = 'FATOR_TEMPO_VIAGEM'
          AND valido_desde <= now()
        ORDER BY valido_desde DESC
        LIMIT 1
        """
    ).fetchone()
    if row and row.get("valor"):
        try:
            fator = float(str(row["valor"]).replace(",", "."))
            if 0 < fator <= 2:
                return fator
        except ValueError:
            pass
    return FATOR_TEMPO_VIAGEM_PADRAO


# Limites à duração de uma visita quando o coordenador edita os horários:
# apanham erros de digitação (visita de 1 min) e valores absurdos (6 h).
# Valores provisórios até serem confirmados com a ULSBA; configuráveis em
# parametro_sistema. No futuro a duração sugerida virá da complexidade (RF39).
DURACAO_VISITA_MINIMA_PADRAO_MIN = 10
DURACAO_VISITA_MAXIMA_PADRAO_MIN = 180


def _parametro_inteiro(conn, chave: str) -> Optional[int]:
    row = conn.execute(
        """
        SELECT valor
        FROM parametro_sistema
        WHERE chave = %s
          AND valido_desde <= now()
        ORDER BY valido_desde DESC
        LIMIT 1
        """,
        (chave,),
    ).fetchone()
    if row and row.get("valor"):
        try:
            return int(str(row["valor"]).strip())
        except ValueError:
            return None
    return None


def obter_limites_duracao_visita(conn) -> tuple[int, int]:
    # Mesmo padrão dos outros parâmetros: valor em vigor ou o padrão. Um par
    # incoerente (mínimo >= máximo, ou valores não positivos) cai para os padrões.
    minimo = _parametro_inteiro(conn, "DURACAO_VISITA_MINIMA_MIN") or DURACAO_VISITA_MINIMA_PADRAO_MIN
    maximo = _parametro_inteiro(conn, "DURACAO_VISITA_MAXIMA_MIN") or DURACAO_VISITA_MAXIMA_PADRAO_MIN
    if minimo <= 0 or maximo <= minimo:
        return DURACAO_VISITA_MINIMA_PADRAO_MIN, DURACAO_VISITA_MAXIMA_PADRAO_MIN
    return minimo, maximo


# Percurso da volta guardado em volta.percurso_estimado (geography LineString).
# Atenção à ordem: a rota (e o Leaflet) usam [lat, lng]; o PostGIS (WKT e
# GeoJSON) usa (x=lng, y=lat). As duas conversões ficam só aqui.
#
# Para gravar: INSERT/UPDATE ... ST_GeogFromText(%s), com o valor de
# percurso_wkt(rota) (None grava NULL).
def percurso_wkt(rota: Optional[dict]) -> Optional[str]:
    if rota is None or len(rota.get("geometria") or []) < 2:
        return None
    pontos = ", ".join(f"{lng} {lat}" for lat, lng in rota["geometria"])
    return f"SRID=4326;LINESTRING({pontos})"


# Para ler: SELECT ST_AsGeoJSON(percurso_estimado) e converter com esta função.
def percurso_de_geojson(texto: Optional[str]) -> Optional[list[list[float]]]:
    if not texto:
        return None
    return [[lat, lng] for lng, lat in json.loads(texto)["coordinates"]]


# Paragens por onde a equipa passa (alias p): uma paragem só com visitas
# canceladas antes de começarem deixa de fazer parte da rota.
PARAGEM_NA_ROTA_SQL = """EXISTS (
    SELECT 1 FROM visita vr
    WHERE vr.paragem_id = p.id AND (vr.estado <> 'CANCELADA' OR vr.inicio_real IS NOT NULL)
)"""


def paragens_na_rota(conn, volta_id: int) -> list[dict]:
    """Paragens (id, ordem, local_id) da rota. Se todas as visitas foram canceladas, as planeadas."""
    linhas = conn.execute(
        f"""
        SELECT p.id, p.ordem, p.local_id, {PARAGEM_NA_ROTA_SQL} AS na_rota
        FROM paragem p WHERE p.volta_id = %s ORDER BY p.ordem
        """,
        (volta_id,),
    ).fetchall()
    return [l for l in linhas if l["na_rota"]] or linhas


def estimar_rota_volta(conn, local_ids: list[int]) -> Optional[dict]:
    # Rota por estrada Base -> locais (pela ordem das paragens) -> Base.
    # Devolve None (sem bloquear a criação da volta) se faltar a base ou as
    # coordenadas de algum local, ou se o ORS estiver indisponível.
    linhas = conn.execute(
        """
        SELECT id, tipo::text AS tipo,
               ST_Y(geom::geometry) AS lat, ST_X(geom::geometry) AS lng
        FROM local
        WHERE (id = ANY(%s) OR tipo = 'BASE') AND geom IS NOT NULL
        ORDER BY id
        """,
        (local_ids,),
    ).fetchall()
    base = next((l for l in linhas if l["tipo"] == "BASE"), None)
    coordenadas = {l["id"]: (l["lat"], l["lng"]) for l in linhas}
    if base is None or any(local_id not in coordenadas for local_id in local_ids):
        sem_coordenadas = [local_id for local_id in local_ids if local_id not in coordenadas]
        logger.warning(
            "Rota não calculada: %s.",
            "falta a Base com coordenadas" if base is None else f"locais sem coordenadas {sem_coordenadas}",
        )
        return None

    ponto_base = (base["lat"], base["lng"])
    pontos = [ponto_base, *(coordenadas[local_id] for local_id in local_ids), ponto_base]
    try:
        return calcular_rota(pontos)
    except RotaIndisponivel as erro:
        # Sem bloquear, mas deixa o motivo no log (ex.: chave em falta, quota).
        logger.warning("Rota não calculada pelo ORS: %s", erro)
        return None


def gravar_rota(conn, volta_id: int, paragem_ids: list[int], rota: dict, tempo_min: int) -> None:
    # Distância, deslocação, percurso e troços vêm todos da mesma rota.
    conn.execute(
        """
        UPDATE volta
        SET distancia_estimada_km = %s, metodo_distancia = 'ENCAMINHAMENTO_EXTERNO',
            tempo_deslocacao_estimado_min = %s, percurso_estimado = ST_GeogFromText(%s)
        WHERE id = %s
        """,
        (rota["distancia_km"], tempo_min, percurso_wkt(rota), volta_id),
    )
    conn.execute(
        "UPDATE paragem SET distancia_desde_anterior_km = NULL WHERE volta_id = %s AND NOT (id = ANY(%s))",
        (volta_id, paragem_ids),
    )
    for paragem_id, troco in zip(paragem_ids, rota["trocos"]):
        conn.execute(
            "UPDATE paragem SET distancia_desde_anterior_km = %s WHERE id = %s",
            (troco["distancia_km"], paragem_id),
        )


def limpar_rota(conn, volta_id: int) -> None:
    # Sem rota nova, os dados guardados são de um percurso que já não é o da
    # volta: apagam-se todos, para a ficha não mostrar uma distância errada.
    # rotas_em_falta.py volta a preenchê-los quando o ORS responder.
    conn.execute(
        """
        UPDATE volta
        SET percurso_estimado = NULL, distancia_estimada_km = NULL, metodo_distancia = NULL,
            tempo_deslocacao_estimado_min = NULL
        WHERE id = %s
        """,
        (volta_id,),
    )
    conn.execute("UPDATE paragem SET distancia_desde_anterior_km = NULL WHERE volta_id = %s", (volta_id,))


def exigir_utentes_livres(
    conn, visitas: list[tuple[int, datetime, datetime]], *, exceto_volta_id: Optional[int] = None
) -> None:
    """409 se algum utente já tiver outra visita marcada a essas horas.

    `visitas`: (utente_id, início, fim). A BD também o impede
    (ex_visita_utente_sem_sobreposicao), mas sem dizer quem nem com que volta.
    """
    if not visitas:
        return
    ocupados = conn.execute(
        """
        SELECT DISTINCT u.nome, vis.inicio_previsto, vis.fim_previsto, p.volta_id
        FROM unnest(%s::integer[], %s::timestamptz[], %s::timestamptz[]) AS nova(utente_id, inicio, fim)
        JOIN visita vis ON vis.utente_id = nova.utente_id
                       AND vis.estado IN ('PLANEADA', 'EM_CURSO')
                       AND vis.inicio_previsto < nova.fim AND vis.fim_previsto > nova.inicio
        JOIN paragem p ON p.id = vis.paragem_id
        JOIN utente u ON u.id = vis.utente_id
        WHERE p.volta_id IS DISTINCT FROM %s
        ORDER BY vis.inicio_previsto, u.nome
        """,
        ([v[0] for v in visitas], [v[1] for v in visitas], [v[2] for v in visitas], exceto_volta_id),
    ).fetchall()
    if ocupados:
        frases = [
            f"{o['nome']} já tem visita das {hora_lisboa(o['inicio_previsto'])} às "
            f"{hora_lisboa(o['fim_previsto'])} na Volta #{o['volta_id']}."
            for o in ocupados
        ]
        raise HTTPException(status_code=409, detail=" ".join([*frases, "Escolha outra hora ou retire o utente."]))


def hora_lisboa(instante: datetime) -> str:
    return _garantir_tz(instante).astimezone(LISBOA).strftime("%H:%M")


def validar_horarios_reais_coerentes(
    *,
    partida_real: Optional[datetime],
    regresso_real: Optional[datetime],
    visitas: list[VisitaAgendaItem],
) -> None:
    # As horas reais das visitas têm de caber entre a saída e o regresso reais
    # da volta: a equipa não chega a um utente antes de sair de Beja, nem
    # termina uma visita depois de ter regressado. Só se compara com o que já
    # está registado (sem saída real registada, não há limite inferior).
    partida = _garantir_tz(partida_real)
    regresso = _garantir_tz(regresso_real)
    for v in visitas:
        if v.estado == "CANCELADA":
            continue
        inicio = _garantir_tz(v.inicio_real)
        fim = _garantir_tz(v.fim_real)
        if partida is not None and inicio is not None and inicio < partida:
            raise HTTPException(
                status_code=400,
                detail=(
                    f"A visita {v.visita_id} tem início real às {hora_lisboa(inicio)}, antes da saída real "
                    f"da volta ({hora_lisboa(partida)}). Corrija a saída real ou o horário da visita."
                ),
            )
        if regresso is not None and fim is not None and fim > regresso:
            raise HTTPException(
                status_code=400,
                detail=(
                    f"A visita {v.visita_id} tem fim real às {hora_lisboa(fim)}, depois do regresso real "
                    f"da volta ({hora_lisboa(regresso)}). Corrija o regresso real ou o horário da visita."
                ),
            )


# Margem sobre a deslocação estimada ao validar o início real de uma visita:
# a estimativa do ORS (já com o fator) pode ser mais longa do que a viagem
# real, e não se pode impedir o registo da hora certa. Com 30%, uma deslocação
# estimada de 20 min exige pelo menos 14 min entre visitas. Configurável em
# parametro_sistema (MARGEM_DESLOCACAO_REAL_PCT, 0-90).
MARGEM_DESLOCACAO_REAL_PADRAO_PCT = 30


def obter_margem_deslocacao_real(conn) -> int:
    margem = _parametro_inteiro(conn, "MARGEM_DESLOCACAO_REAL_PCT")
    if margem is None or not 0 <= margem <= 90:
        return MARGEM_DESLOCACAO_REAL_PADRAO_PCT
    return margem


class _Deslocacoes:
    """Paragens de uma volta e tempos estimados de cada troço.

    A rota só é pedida quando um troço é mesmo preciso (ex.: visitas no mesmo
    local não precisam), e no máximo uma vez.
    """

    _POR_PEDIR = object()

    def __init__(self, conn, volta_id: int):
        self.conn = conn
        self.paragens = paragens_na_rota(conn, volta_id)
        self.posicao = {p["ordem"]: i for i, p in enumerate(self.paragens)}
        self._rota = self._POR_PEDIR

    def troco(self, indice: int) -> Optional[tuple[float, int]]:
        # trocos[0] = Base -> 1.ª paragem; trocos[k] = paragem k-1 -> paragem k;
        # o último é a última paragem -> Base. Devolve (minutos estimados com
        # o fator, margem %) ou None sem rota.
        if self._rota is self._POR_PEDIR:
            self._rota = estimar_rota_volta(self.conn, [p["local_id"] for p in self.paragens])
        if self._rota is None:
            return None
        estimada = self._rota["trocos"][indice]["duracao_min"] * obter_fator_tempo_viagem(self.conn)
        return estimada, obter_margem_deslocacao_real(self.conn)


def _deslocacao_minima(troco: tuple[float, int]) -> timedelta:
    estimada, margem = troco
    return timedelta(minutes=int(estimada * (100 - margem) / 100))


def _minimo_com_margem(referencia: datetime, troco: tuple[float, int]) -> datetime:
    return referencia + _deslocacao_minima(troco)


def _limite_inicio_real(
    desl: _Deslocacoes, partida_real: Optional[datetime], visitas: list[VisitaAgendaItem], indice: int
) -> Optional[tuple[datetime, str]]:
    # O início real de uma visita não pode ser antes de: fim real da visita
    # anterior (ou saída real da volta, se for a primeira) + deslocação
    # estimada até este local, menos uma margem. Na mesma paragem (mesmo
    # local) não há deslocação. Só há limite quando se sabe a referência e o
    # troço: visita anterior sem fim real, paragens não seguidas (ex.: uma
    # paragem pelo meio só com visitas canceladas) ou rota indisponível não
    # bloqueiam o registo. Devolve (hora mínima, motivo) ou None.
    alvo = visitas[indice]
    anterior = next((v for v in reversed(visitas[:indice]) if v.estado != "CANCELADA"), None)
    pos_alvo = desl.posicao.get(alvo.paragem_ordem)
    if pos_alvo is None:
        return None

    if anterior is None:
        referencia, descricao = _garantir_tz(partida_real), "a saída real da volta"
        if referencia is None or pos_alvo != 0:
            return None
    else:
        referencia, descricao = _garantir_tz(anterior.fim_real), "o fim real da visita anterior"
        pos_anterior = desl.posicao.get(anterior.paragem_ordem)
        if referencia is None or pos_anterior is None:
            return None
        if pos_anterior == pos_alvo:
            return referencia, f"{descricao} foi às {hora_lisboa(referencia)} (mesmo local, sem deslocação)"
        if pos_alvo != pos_anterior + 1:
            return None

    troco = desl.troco(pos_alvo)
    if troco is None:
        return None
    estimada, margem = troco
    return _minimo_com_margem(referencia, troco), (
        f"{descricao} foi às {hora_lisboa(referencia)} e a deslocação estimada até este local "
        f"é de {round(estimada)} min (aceita-se até {margem}% menos)"
    )


def _maximo_antes_de(desl: _Deslocacoes, seguinte: VisitaAgendaItem, pos_origem: Optional[int]) -> tuple[datetime, str]:
    # Última hora a que se podia sair da paragem `pos_origem` (-1 = Base) e
    # ainda chegar à visita `seguinte`, já começada. Sem um troço direto ou
    # sem rota, conta só a hora de início dessa visita.
    inicio = _garantir_tz(seguinte.inicio_real)
    motivo = f"a visita seguinte começou às {hora_lisboa(inicio)}"
    pos = desl.posicao.get(seguinte.paragem_ordem)
    if pos is None or pos_origem is None or pos != pos_origem + 1:
        return inicio, motivo
    troco = desl.troco(pos)
    if troco is None:
        return inicio, motivo
    return inicio - _deslocacao_minima(troco), (
        f"{motivo} e a deslocação estimada até lá é de {round(troco[0])} min (aceita-se até {troco[1]}% menos)"
    )


def _limite_fim_real(
    desl: _Deslocacoes, visitas: list[VisitaAgendaItem], indice: int
) -> Optional[tuple[datetime, str]]:
    # Ao corrigir o fim de uma visita, a seguinte pode já ter começado: o fim
    # tem de deixar tempo para a deslocação até ela (a mesma margem do início).
    seguintes = [v for v in visitas[indice + 1:] if v.estado != "CANCELADA"]
    comecadas = [v for v in seguintes if v.inicio_real is not None]
    if not comecadas:
        return None
    primeira = min(comecadas, key=lambda v: _garantir_tz(v.inicio_real))
    # Com uma visita por fazer pelo meio, não há um troço direto a comparar.
    origem = desl.posicao.get(visitas[indice].paragem_ordem) if primeira is seguintes[0] else None
    return _maximo_antes_de(desl, primeira, origem)


def _limite_partida_real(desl: _Deslocacoes, visitas: list[VisitaAgendaItem]) -> Optional[tuple[datetime, str]]:
    ativas = [v for v in visitas if v.estado != "CANCELADA"]
    comecadas = [v for v in ativas if v.inicio_real is not None]
    if not comecadas:
        return None
    primeira = min(comecadas, key=lambda v: _garantir_tz(v.inicio_real))
    maximo, motivo = _maximo_antes_de(desl, primeira, -1 if primeira is ativas[0] else None)
    return maximo, motivo.replace("a visita seguinte", "a primeira visita")


def _limite_regresso_real(desl: _Deslocacoes, visitas: list[VisitaAgendaItem]) -> Optional[tuple[datetime, str]]:
    # O regresso real a Beja não pode ser antes do fim real da última visita
    # (não cancelada) + deslocação estimada da sua paragem até à Base, menos
    # a margem. Sem fim real nessa visita, se ela não estiver na última
    # paragem (as seguintes só têm canceladas) ou sem rota, não há limite.
    ultima = next((v for v in reversed(visitas) if v.estado != "CANCELADA"), None)
    if ultima is None or ultima.fim_real is None:
        return None
    if not desl.paragens or desl.paragens[-1]["ordem"] != ultima.paragem_ordem:
        return None
    troco = desl.troco(len(desl.paragens))
    if troco is None:
        return None
    referencia = _garantir_tz(ultima.fim_real)
    estimada, margem = troco
    return _minimo_com_margem(referencia, troco), (
        f"o fim real da última visita ({ultima.visita_id}) foi às {hora_lisboa(referencia)} e a "
        f"deslocação estimada até Beja é de {round(estimada)} min (aceita-se até {margem}% menos)"
    )


def validar_inicio_real_apos_deslocacao(
    conn,
    *,
    volta_id: int,
    partida_real: Optional[datetime],
    visitas: list[VisitaAgendaItem],
    visita_id: int,
    novo_inicio_real: datetime,
) -> None:
    indice = next((i for i, v in enumerate(visitas) if v.visita_id == visita_id), None)
    if indice is None:
        return
    limite = _limite_inicio_real(_Deslocacoes(conn, volta_id), partida_real, visitas, indice)
    if limite is None or _garantir_tz(novo_inicio_real) >= limite[0]:
        return
    minimo, motivo = limite
    raise HTTPException(
        status_code=400,
        detail=f"A visita {visita_id} não pode começar antes das {hora_lisboa(minimo)}: {motivo}.",
    )


def validar_regresso_real_apos_deslocacao(
    conn,
    *,
    volta_id: int,
    visitas: list[VisitaAgendaItem],
    novo_regresso_real: datetime,
) -> None:
    limite = _limite_regresso_real(_Deslocacoes(conn, volta_id), visitas)
    if limite is None or _garantir_tz(novo_regresso_real) >= limite[0]:
        return
    minimo, motivo = limite
    raise HTTPException(
        status_code=400,
        detail=f"O regresso real não pode ser antes das {hora_lisboa(minimo)}: {motivo}.",
    )


def validar_fim_real_antes_da_seguinte(
    conn, *, volta_id: int, visitas: list[VisitaAgendaItem], visita_id: int, novo_fim_real: datetime
) -> None:
    indice = next((i for i, v in enumerate(visitas) if v.visita_id == visita_id), None)
    # Um fim já gravado e que não muda não se volta a julgar.
    if indice is None or _garantir_tz(novo_fim_real) == _garantir_tz(visitas[indice].fim_real):
        return
    limite = _limite_fim_real(_Deslocacoes(conn, volta_id), visitas, indice)
    if limite is not None and _garantir_tz(novo_fim_real) > limite[0]:
        raise HTTPException(
            status_code=400,
            detail=f"O fim desta visita não pode ser depois das {hora_lisboa(limite[0])}: {limite[1]}.",
        )


def validar_partida_real_antes_da_primeira(
    conn, *, volta_id: int, visitas: list[VisitaAgendaItem], nova_partida_real: datetime
) -> None:
    limite = _limite_partida_real(_Deslocacoes(conn, volta_id), visitas)
    if limite is not None and _garantir_tz(nova_partida_real) > limite[0]:
        raise HTTPException(
            status_code=400,
            detail=f"A saída real não pode ser depois das {hora_lisboa(limite[0])}: {limite[1]}.",
        )


def limites_horarios_reais(
    conn, *, volta_id: int, partida_real: Optional[datetime], visitas: list[VisitaAgendaItem]
) -> dict:
    """Os mesmos limites das validações acima, para o frontend os usar nos campos de hora.

    inicio_minimo e fim_maximo são {visita_id: hora}; só têm as visitas com limite.
    """
    desl = _Deslocacoes(conn, volta_id)
    inicios, fins = {}, {}
    for indice, visita in enumerate(visitas):
        if visita.estado == "CANCELADA":
            continue
        inicio = _limite_inicio_real(desl, partida_real, visitas, indice)
        if inicio is not None:
            inicios[visita.visita_id] = inicio[0]
        fim = _limite_fim_real(desl, visitas, indice)
        if fim is not None:
            fins[visita.visita_id] = fim[0]
    regresso = _limite_regresso_real(desl, visitas)
    partida = _limite_partida_real(desl, visitas)
    return {
        "inicio_minimo": inicios,
        "fim_maximo": fins,
        "partida_maxima": partida[0] if partida is not None else None,
        "regresso_minimo": regresso[0] if regresso is not None else None,
    }


def carregar_visitas_para_ajuste(volta_id: int, conn) -> list[VisitaAgendaItem]:
    # Carrega todas as visitas da volta (de todas as paragens) no formato
    # VisitaAgendaItem esperado pelas funções de ajuste de horário do
    # serviço horarios_volta — a conversão linha SQL -> dataclass fica aqui
    # para o serviço continuar sem depender do formato das queries.
    linhas = conn.execute(
        """
        SELECT vis.id AS visita_id,
               p.ordem AS paragem_ordem,
               vis.estado,
               vis.inicio_previsto,
               vis.fim_previsto,
               vis.inicio_real,
               vis.fim_real
        FROM paragem p
        JOIN visita vis ON vis.paragem_id = p.id
        WHERE p.volta_id = %s
        ORDER BY p.ordem, vis.inicio_previsto NULLS LAST, vis.id
        """,
        (volta_id,),
    ).fetchall()

    return [
        VisitaAgendaItem(
            visita_id=linha["visita_id"],
            paragem_ordem=linha["paragem_ordem"],
            estado=linha["estado"],
            inicio_previsto=linha["inicio_previsto"],
            fim_previsto=linha["fim_previsto"],
            inicio_real=linha["inicio_real"],
            fim_real=linha["fim_real"],
        )
        for linha in linhas
    ]


def validar_viatura_para_data(viatura_id: int, data: date, conn) -> None:
    """Valida a viatura da frota para a volta, sem consultar a equipa.

    A viatura é um recurso da volta; as visitas dessa volta partilham-na
    através de paragem.volta_id. A validação não depende de equipa_id.
    """
    viatura = conn.execute(
        "SELECT estado FROM viatura WHERE id = %s",
        (viatura_id,),
    ).fetchone()
    if viatura is None:
        raise HTTPException(status_code=404, detail="Viatura não encontrada.")
    if viatura["estado"] != "OPERACIONAL":
        raise HTTPException(status_code=409, detail="A viatura não está operacional.")

    bloqueio = conn.execute(
        """
        SELECT 1 FROM viatura_bloqueio
        WHERE viatura_id = %s AND data_inicio <= %s AND data_fim >= %s
        LIMIT 1
        """,
        (viatura_id, data, data),
    ).fetchone()
    if bloqueio:
        raise HTTPException(status_code=409, detail="A viatura está bloqueada na data selecionada.")


def _procurar_volta_em_conflito(volta_id: int, campo: str, conn):
    # Devolve a outra volta (CONFIRMADA/EM_CURSO) que partilha a mesma
    # viatura/equipa desta e cujo horário se sobrepõe — para a mensagem de
    # erro poder dizer exatamente qual é o conflito, em vez de só recusar.
    coluna = "viatura_id" if campo == "viatura" else "equipa_id"
    return conn.execute(
        f"""
        SELECT v2.id, v2.partida_prevista, v2.regresso_previsto
        FROM volta v1
        JOIN volta v2
            ON v2.{coluna} = v1.{coluna}
           AND v2.id != v1.id
           AND v2.estado IN ('CONFIRMADA', 'EM_CURSO')
           AND tstzrange(v2.partida_prevista, v2.regresso_previsto)
               && tstzrange(v1.partida_prevista, v1.regresso_previsto)
        WHERE v1.id = %s
        LIMIT 1
        """,  # nosec: `coluna` vem só de uma constante interna, nunca de input do pedido
        (volta_id,),
    ).fetchone()


def mensagem_conflito_confirmacao(erro: psycopg.Error, volta_id: int, conn) -> str:
    # ex_volta_viatura_sem_sobreposicao / ex_volta_equipa_sem_sobreposicao
    # (migração 0001) só se aplicam a voltas CONFIRMADA/EM_CURSO — por isso
    # só disparam agora, ao confirmar, não na criação em RASCUNHO. Ao
    # contrário dos triggers DEFERRABLE INITIALLY DEFERRED, uma violação de
    # EXCLUDE dá erro imediato no próprio INSERT/UPDATE, não só no commit.
    texto = str(erro)
    if "ex_volta_viatura_sem_sobreposicao" in texto:
        campo = "viatura"
    elif "ex_volta_equipa_sem_sobreposicao" in texto:
        campo = "equipa"
    else:
        return traduzir_erro(erro)[1]

    conflito = _procurar_volta_em_conflito(volta_id, campo, conn)
    if conflito is None:
        return f"Esta {campo} já está confirmada noutra volta com horário sobreposto nesta data."

    inicio = conflito["partida_prevista"].astimezone(LISBOA).strftime("%H:%M")
    fim = conflito["regresso_previsto"].astimezone(LISBOA).strftime("%H:%M")
    return (
        f"Esta {campo} já está confirmada na Volta #{conflito['id']}, das {inicio} às {fim}. "
        f"Ajusta o horário ou escolhe outra {campo} antes de confirmar."
    )


def commit_ou_erro(conn):
    # Commit dentro do próprio handler, para os endpoints que a seguir leem e
    # devolvem a ficha já atualizada: os triggers DEFERRABLE (ex.:
    # trg_volta_validar_confirmacao) só correm no COMMIT, e uma falha tem de
    # ser devolvida como erro antes dessa leitura.
    with tratar_erro_bd(conn):
        conn.commit()
