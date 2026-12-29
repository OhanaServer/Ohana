-- Finalidad opcional e independiente para envío externo anonimizado a proveedor IA.
-- Desactivada por defecto: ANALISIS_LOCAL no autoriza transferencias externas.
ALTER TABLE consentimientos_lopdp
  DROP CONSTRAINT consentimientos_lopdp_finalidad_check,
  ADD CONSTRAINT consentimientos_lopdp_finalidad_check
  CHECK (finalidad IN ('REGISTRO_ABC','INTERVENCION','HISTORIAL','ANALISIS_LOCAL','ANALISIS_EXTERNO_IA'));

-- Se suma a consent_tenant y analysis_consent. Restringe lectura y registro
-- de ANALISIS_EXTERNO_IA al titular y al profesional destinatario de la institución.
CREATE POLICY external_analysis_consent ON consentimientos_lopdp AS RESTRICTIVE
  USING (finalidad <> 'ANALISIS_EXTERNO_IA' OR (
    (app_role() IN ('FAMILIA','REPRESENTANTE') AND autorizante_id = app_user_id())
    OR (app_role() IN ('PSICOLOGO','DECE_INCLUSION') AND destinatario_id = app_user_id())
  ))
  WITH CHECK (finalidad <> 'ANALISIS_EXTERNO_IA' OR (
    app_role() IN ('FAMILIA','REPRESENTANTE') AND autorizante_id = app_user_id()
    AND destinatario_id <> autorizante_id
  ));
