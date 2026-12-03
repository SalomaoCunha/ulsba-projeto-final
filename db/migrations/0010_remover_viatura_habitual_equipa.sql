-- Feedback da Prof. Teresa Godinho (2026-12-02): a viatura não pertence a uma equipa.
-- A viatura é escolhida para cada volta, independentemente da equipa executante;
-- as visitas dessa volta usam a mesma viatura via visita -> paragem -> volta.
-- Mantêm-se intactas as relações e históricos de volta.viatura_id.
BEGIN;

ALTER TABLE public.equipa
    DROP COLUMN IF EXISTS viatura_habitual_id;

COMMENT ON TABLE public.equipa IS
    'Equipa de profissionais cuja composição varia no tempo (equipa_membro). Sem viatura habitual; a viatura é escolhida independentemente na volta.';

COMMIT;
