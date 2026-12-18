-- Revisão do commit a00b240: o mapa do detalhe da volta chamava o ORS sempre
-- que era aberto (gastava quota, não incluía a Base e mostrava uma distância
-- diferente da gravada). Passa a guardar-se o percurso por estrada calculado
-- no planeamento (Base -> paragens -> Base), da mesma chamada que dá a
-- distância e os tempos de deslocação, e o mapa só o desenha.
BEGIN;

ALTER TABLE public.volta
    ADD COLUMN IF NOT EXISTS percurso_estimado geography(LineString, 4326);

-- O percurso vem da mesma rota que a distância estimada: não existe um sem o
-- outro (a distância pode existir sem percurso, nas voltas anteriores a esta
-- migração até o script de recálculo as preencher).
ALTER TABLE public.volta
    ADD CONSTRAINT ck_volta_percurso_com_distancia
    CHECK (percurso_estimado IS NULL OR distancia_estimada_km IS NOT NULL);

COMMENT ON COLUMN public.volta.percurso_estimado IS
    'Percurso por estrada estimado no planeamento (Base -> paragens -> Base), via OpenRouteService. Nulo se não foi possível calcular.';

COMMIT;
