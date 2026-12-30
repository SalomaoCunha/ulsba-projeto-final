-- Feedback das Profs. Teresa Godinho e Elsa Rodrigues (2026-12-29): as voltas
-- antigas continuavam sem distância nem percurso por estrada, e o mapa ligava
-- as paragens em linha reta.
--
-- Os valores por estrada vêm do OpenRouteService, por isso não podem ser
-- calculados em SQL: quem os preenche é o backend (ao arrancar) ou o script
-- backend/scripts/recalcular_deslocacoes.py. Esta migração remove o que os
-- impedia de ficar gravados e garante que não volta a haver linha reta.
BEGIN;

-- 1. Gravar a distância ou o percurso não altera a tripulação, a viatura nem
--    os horários, mas obrigava a revalidar a volta toda. Uma volta antiga que
--    já não cumpre essas regras (ex.: profissional que entretanto saiu da
--    equipa) recusava a rota. Os gatilhos passam a disparar só com as colunas
--    que essas regras usam; as funções de validação não mudam.
--    Tem de vir antes dos UPDATE: com eventos diferidos pendentes, o
--    PostgreSQL não deixa alterar a tabela.
DROP TRIGGER trg_volta_validar_confirmacao ON public.volta;
CREATE CONSTRAINT TRIGGER trg_volta_validar_confirmacao
    AFTER INSERT OR UPDATE OF
        data, estado, equipa_id, viatura_id, local_base_id,
        partida_prevista, regresso_previsto, partida_real, regresso_real,
        confirmada_por, confirmada_em
    ON public.volta
    DEFERRABLE INITIALLY DEFERRED
    FOR EACH ROW
    WHEN (NEW.estado IN ('CONFIRMADA', 'EM_CURSO', 'CONCLUIDA'))
    EXECUTE FUNCTION public.fn_volta_validar_confirmacao();

DROP TRIGGER trg_paragem_revalidar_volta ON public.paragem;
CREATE CONSTRAINT TRIGGER trg_paragem_revalidar_volta
    AFTER INSERT OR DELETE OR UPDATE OF volta_id, ordem, local_id, geom_planeada, coordenada_registada_em
    ON public.paragem
    DEFERRABLE INITIALLY DEFERRED
    FOR EACH ROW
    EXECUTE FUNCTION public.fn_validar_dependencia_operacional();

-- 2. Estimativas em linha reta: apagam-se por inteiro (volta e troços), para
--    a volta ficar "por calcular" e ser preenchida com a rota por estrada.
UPDATE public.paragem p
SET distancia_desde_anterior_km = NULL
FROM public.volta v
WHERE v.id = p.volta_id AND v.metodo_distancia = 'LINHA_RETA';

UPDATE public.volta
SET distancia_estimada_km = NULL,
    metodo_distancia = NULL,
    tempo_deslocacao_estimado_min = NULL,
    percurso_estimado = NULL
WHERE metodo_distancia = 'LINHA_RETA';

-- 3. A partir daqui a BD recusa distâncias de voltas em linha reta. O valor
--    continua no ENUM porque o PostgreSQL não permite remover valores.
ALTER TABLE public.volta
    ADD CONSTRAINT ck_volta_distancia_por_estrada
    CHECK (metodo_distancia IS DISTINCT FROM 'LINHA_RETA');

COMMENT ON CONSTRAINT ck_volta_distancia_por_estrada ON public.volta IS
    'A distância estimada da volta é sempre por estrada; sem rota, fica nula (por calcular).';

COMMIT;
