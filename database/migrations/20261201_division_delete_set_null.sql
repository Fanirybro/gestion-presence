-- Permettre la suppression d'une division sans supprimer ses agents.
-- Les agents sont détachés de la division (division_id = NULL) par défaut.
BEGIN;

ALTER TABLE public.personnel
  ALTER COLUMN division_id DROP NOT NULL;

DO $$
DECLARE
  fk_name text;
BEGIN
  -- Retirer l'ancienne clé étrangère vers divisions, quel que soit son nom.
  FOR fk_name IN
    SELECT con.conname
    FROM pg_constraint con
    WHERE con.conrelid = 'public.personnel'::regclass
      AND con.confrelid = 'public.divisions'::regclass
      AND con.contype = 'f'
  LOOP
    EXECUTE format('ALTER TABLE public.personnel DROP CONSTRAINT %I', fk_name);
  END LOOP;
END;
$$;

ALTER TABLE public.personnel
  ADD CONSTRAINT personnel_division_id_fkey
  FOREIGN KEY (division_id)
  REFERENCES public.divisions(id)
  ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS personnel_division_idx
  ON public.personnel (organisation_id, division_id);

COMMIT;
