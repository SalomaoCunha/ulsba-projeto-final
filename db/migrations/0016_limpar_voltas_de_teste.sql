-- Limpeza das voltas de demonstração com horários impossíveis (visitas sem
-- tempo de deslocação), das que ficaram por fechar e das usadas em testes.
-- Cada volta é identificada pelo id e pela data: numa base de dados onde esse
-- id seja de outra volta, não apaga nada. Os utentes e a auditoria mantêm-se.
BEGIN;

CREATE TEMPORARY TABLE volta_a_apagar ON COMMIT DROP AS
SELECT v.id
FROM public.volta v
JOIN (VALUES
    (13, DATE '2026-11-12'), (14, DATE '2026-11-13'), (15, DATE '2026-11-06'),
    (16, DATE '2026-11-16'), (17, DATE '2026-11-11'), (18, DATE '2026-11-10'),
    (19, DATE '2026-12-08'), (20, DATE '2026-12-09'), (21, DATE '2026-12-16'),
    (22, DATE '2026-12-21'), (24, DATE '2027-11-17'), (25, DATE '2027-02-11'),
    (26, DATE '2027-02-12')
) AS alvo (id, data) ON alvo.id = v.id AND alvo.data = v.data;

CREATE TEMPORARY TABLE visita_a_apagar ON COMMIT DROP AS
SELECT vis.id
FROM public.visita vis
JOIN public.paragem p ON p.id = vis.paragem_id
WHERE p.volta_id IN (SELECT id FROM volta_a_apagar);

-- As ocorrências são imutáveis; o gatilho só é suspenso durante a limpeza.
ALTER TABLE public.ocorrencia DISABLE TRIGGER trg_ocorrencia_imutavel;
DELETE FROM public.ocorrencia
WHERE volta_id IN (SELECT id FROM volta_a_apagar)
   OR visita_id IN (SELECT id FROM visita_a_apagar);
SET CONSTRAINTS ALL IMMEDIATE;
ALTER TABLE public.ocorrencia ENABLE TRIGGER trg_ocorrencia_imutavel;
SET CONSTRAINTS ALL DEFERRED;

DELETE FROM public.visita_participante WHERE visita_id IN (SELECT id FROM visita_a_apagar);
DELETE FROM public.visita WHERE id IN (SELECT id FROM visita_a_apagar);
DELETE FROM public.paragem WHERE volta_id IN (SELECT id FROM volta_a_apagar);
DELETE FROM public.volta_profissional WHERE volta_id IN (SELECT id FROM volta_a_apagar);
DELETE FROM public.volta WHERE id IN (SELECT id FROM volta_a_apagar);

COMMIT;
