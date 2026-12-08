-- Feedback da Prof. Teresa Godinho (2026-12-02): a duração prevista da volta
-- tem de contar com as deslocações entre paragens, calculadas por estrada
-- (OpenRouteService) e não em linha reta.
-- Guarda o tempo total de deslocação estimado (Base -> paragens -> Base) no
-- momento do planeamento. Não se deriva de "regresso - partida - visitas"
-- porque um atraso registado desloca o regresso previsto e inflacionaria
-- esse resto sem que o trajeto tenha mudado.
BEGIN;

ALTER TABLE public.volta
    ADD COLUMN IF NOT EXISTS tempo_deslocacao_estimado_min numeric(6,1);

ALTER TABLE public.volta
    ADD CONSTRAINT ck_volta_tempo_deslocacao_estimado
    CHECK (tempo_deslocacao_estimado_min IS NULL OR tempo_deslocacao_estimado_min >= 0);

COMMENT ON COLUMN public.volta.tempo_deslocacao_estimado_min IS
    'Tempo total de deslocação estimado (min) no planeamento, por estrada, já com o fator de correção FATOR_TEMPO_VIAGEM. Nulo se não foi possível calcular.';

COMMIT;
