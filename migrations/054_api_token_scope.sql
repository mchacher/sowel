-- Spec 241 — NULL = the token takes its owner's role; 'assistant' = equipments + intents only.
ALTER TABLE api_tokens ADD COLUMN scope TEXT;
