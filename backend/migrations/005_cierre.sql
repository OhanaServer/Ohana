-- Distinguir un episodio pendiente de uno cerrado sin valoración, sin fechar
-- retrospectivamente registros históricos.
ALTER TABLE registros_crisis_abc ADD COLUMN cerrado_en timestamptz;

-- Estas restricciones se suman a episode_tenant. La visibilidad del estudiante
-- sigue exigiendo institución, membresía y, para docentes, asignación al curso.
-- Psicología ya exige consentimiento por finalidad en 003_rls.sql.
CREATE POLICY episode_consent ON registros_crisis_abc AS RESTRICTIVE
  USING (app_role() = 'PSICOLOGO' OR EXISTS (
    SELECT 1 FROM students s
    CROSS JOIN LATERAL (
      SELECT secuencia, decision, version FROM consentimientos_lopdp
      WHERE perfil_id = s.id AND autorizante_id = s.familia_id
        AND destinatario_id = s.familia_id AND finalidad = 'REGISTRO_ABC'
      ORDER BY secuencia DESC LIMIT 1
    ) base
    WHERE s.id = registros_crisis_abc.perfil_id
      AND base.decision = 'ACEPTAR' AND base.version IN ('1.0.0', '1.1.0')
      AND (s.familia_id = app_user_id() OR (
        SELECT decision = 'ACEPTAR' AND version = '1.1.0' AND secuencia > base.secuencia
        FROM consentimientos_lopdp
        WHERE perfil_id = s.id AND autorizante_id = s.familia_id AND destinatario_id = app_user_id()
          AND finalidad = CASE app_role()
            WHEN 'DOCENTE' THEN 'INTERVENCION'
            WHEN 'DECE_INCLUSION' THEN 'HISTORIAL'
          END
        ORDER BY secuencia DESC LIMIT 1
      ))
  ));

CREATE POLICY episode_start ON registros_crisis_abc AS RESTRICTIVE FOR INSERT
  WITH CHECK (app_role() <> 'DECE_INCLUSION' AND cerrado_en IS NULL
    AND efectividad IS NULL AND valorada_en IS NULL);

CREATE POLICY episode_close ON registros_crisis_abc AS RESTRICTIVE FOR UPDATE
  USING (autor_id = app_user_id() AND app_role() <> 'DECE_INCLUSION'
    AND cerrado_en IS NULL AND efectividad IS NULL)
  WITH CHECK (cerrado_en IS NOT NULL AND (efectividad IS NULL) = (valorada_en IS NULL));
