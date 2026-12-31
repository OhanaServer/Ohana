-- Nueva finalidad independiente. Las aceptaciones previas no se amplían.
ALTER TABLE consentimientos_lopdp
  DROP CONSTRAINT consentimientos_lopdp_finalidad_check,
  ADD CONSTRAINT consentimientos_lopdp_finalidad_check
  CHECK (finalidad IN ('REGISTRO_ABC','INTERVENCION','HISTORIAL','ANALISIS_LOCAL'));

-- Se suma a consent_tenant y a las claves compuestas de institución.
CREATE POLICY analysis_consent ON consentimientos_lopdp AS RESTRICTIVE
  USING (finalidad <> 'ANALISIS_LOCAL' OR (
    (app_role() IN ('FAMILIA','REPRESENTANTE') AND autorizante_id = app_user_id())
    OR (app_role() IN ('PSICOLOGO','DECE_INCLUSION') AND destinatario_id = app_user_id())
  ))
  WITH CHECK (finalidad <> 'ANALISIS_LOCAL' OR (
    app_role() IN ('FAMILIA','REPRESENTANTE') AND autorizante_id = app_user_id()
    AND destinatario_id <> autorizante_id
  ));
