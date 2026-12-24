-- Spec 245: what the owner says a temperature or a humidity measures (a probe in
-- a freezer). NULL = as the device declares it. Apart from category_override,
-- which Sowel recomputes.
--
-- Existing readings are corrected at each startup rather than here, so that a
-- backup taken before this version is corrected too
-- (EquipmentManager.repairMeasureCategories).
ALTER TABLE data_bindings ADD COLUMN user_category TEXT;
