-- RNF04 e docs/arquitetura.md: além de quem altera, o trilho de auditoria
-- passa a guardar quem abriu a ficha de um utente e quando.
BEGIN;

ALTER TYPE public.operacao_auditoria ADD VALUE IF NOT EXISTS 'CONSULTA';

COMMENT ON COLUMN public.auditoria.operacao IS
    'Operação: INSERT, UPDATE, DELETE ou CONSULTA (abertura de uma ficha, sem valores).';

COMMIT;
