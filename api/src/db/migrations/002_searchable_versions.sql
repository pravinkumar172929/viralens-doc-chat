-- The one definition of "can be used to answer": the newest version of each document, and only
-- once it is ready. While a newer version is processing or failed, the document is left out, so an
-- answer can never come from a version the user has already replaced.
-- security_invoker keeps row-level security in force for whoever queries the view.
CREATE VIEW searchable_versions WITH (security_invoker = true) AS
  SELECT v.id, v.document_id, v.user_id, v.version_no, v.page_count, d.name
  FROM document_versions v
  JOIN documents d ON d.id = v.document_id
  WHERE v.status = 'ready'
    AND NOT EXISTS (
      SELECT 1 FROM document_versions newer
      WHERE newer.document_id = v.document_id AND newer.version_no > v.version_no
    );
