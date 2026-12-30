-- As equipas saem do Hospital José Joaquim Fernandes, em Beja, e regressam
-- lá (feedback da Prof. Teresa Godinho, 2026-12-30). A base estava num ponto
-- fictício dos dados de demonstração, a cerca de 300 m.
-- Coordenadas: OpenStreetMap (way 235944289), © OpenStreetMap contributors.
BEGIN;

-- 1. As rotas gravadas partiam do ponto antigo: apagam-se para o backend as
--    recalcular ao arrancar (app/services/rotas_em_falta.py). Só acontece se
--    a base mudar mesmo; numa BD nova ainda não há base nem voltas. Os
--    horários das visitas não são alterados.
CREATE TEMP TABLE _base_a_mudar ON COMMIT DROP AS
SELECT id FROM public.local
WHERE id = (SELECT min(id) FROM public.local WHERE tipo = 'BASE' AND geom IS NOT NULL)
  AND ST_Distance(geom, ST_SetSRID(ST_MakePoint(-7.8696578, 38.0137984), 4326)::geography) > 1;

UPDATE public.paragem
SET distancia_desde_anterior_km = NULL
WHERE distancia_desde_anterior_km IS NOT NULL AND EXISTS (SELECT 1 FROM _base_a_mudar);

UPDATE public.volta
SET percurso_estimado = NULL,
    distancia_estimada_km = NULL,
    metodo_distancia = NULL,
    tempo_deslocacao_estimado_min = NULL
WHERE distancia_estimada_km IS NOT NULL AND EXISTS (SELECT 1 FROM _base_a_mudar);

-- 2. É a primeira BASE com coordenadas que o backend usa (estimar_rota_volta).
UPDATE public.local
SET nome = 'Hospital José Joaquim Fernandes',
    morada = 'Rua Dr. António Fernando Covas Lima',
    codigo_postal = '7801-849',
    localidade = 'Beja',
    geom = ST_SetSRID(ST_MakePoint(-7.8696578, 38.0137984), 4326)::geography,
    origem_coordenadas = 'IMPORTADA'
WHERE id IN (SELECT id FROM _base_a_mudar);

COMMIT;
