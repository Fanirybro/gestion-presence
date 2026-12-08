ALTER TABLE public.face_liveness_challenges RENAME TO defis_vivacite_faciale;

ALTER TABLE public.defis_vivacite_faciale RENAME COLUMN session_key TO empreinte_session;
ALTER TABLE public.defis_vivacite_faciale RENAME COLUMN challenge_id TO identifiant_defi;
ALTER TABLE public.defis_vivacite_faciale RENAME COLUMN direction TO sens_rotation;
ALTER TABLE public.defis_vivacite_faciale RENAME COLUMN expires_at TO expire_le;

ALTER TABLE public.defis_vivacite_faciale
    RENAME CONSTRAINT face_liveness_challenges_pkey TO defis_vivacite_faciale_pkey;
ALTER TABLE public.defis_vivacite_faciale
    RENAME CONSTRAINT face_liveness_challenges_direction_check TO defis_vivacite_faciale_sens_rotation_check;

ALTER INDEX public.face_liveness_challenges_expires_idx RENAME TO defis_vivacite_faciale_expiration_idx;
