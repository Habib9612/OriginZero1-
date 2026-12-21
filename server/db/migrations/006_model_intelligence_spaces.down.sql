-- Model Intelligence Phase 3: Knowledge Spaces, Permissions, Data Governance & Redaction
-- Reversible DOWN migration

DROP TABLE IF EXISTS mi_access_audit;
DROP TABLE IF EXISTS mi_redaction_results;
DROP TABLE IF EXISTS mi_redaction_rules;
DROP TABLE IF EXISTS mi_governance_decisions;
DROP TABLE IF EXISTS mi_governance_policies;
DROP TABLE IF EXISTS mi_resource_permissions;
DROP TABLE IF EXISTS mi_space_documents;
DROP TABLE IF EXISTS mi_knowledge_spaces;
