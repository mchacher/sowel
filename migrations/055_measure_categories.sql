-- Spec 245: `temperature` and `humidity` mean the air inside a room, nothing
-- else. The zone average no longer looks at the alias, only at the category.

-- What the owner says a reading measures (a probe in a freezer). NULL = as the
-- device declares it. Apart from category_override, which Sowel recomputes.
ALTER TABLE data_bindings ADD COLUMN user_category TEXT;

-- Readings whose key says they are not a room's air.
UPDATE device_data SET category = 'temperature_device'
  WHERE key = 'device_temperature' AND category = 'temperature';
UPDATE device_data SET category = 'temperature_soil'
  WHERE key = 'soil_temperature' AND category = 'temperature';
UPDATE device_data SET category = 'humidity_soil'
  WHERE key = 'soil_moisture' AND category = 'humidity';

-- Bindings that only their alias kept out of the average.
-- Same rules as inferDataBindingCategory (src/shared/binding-candidates.ts).
UPDATE data_bindings SET category_override = 'setpoint'
  WHERE category_override IS NULL AND alias = 'setpoint'
    AND device_data_id IN (SELECT id FROM device_data WHERE category = 'temperature');
UPDATE data_bindings SET category_override = 'temperature_water'
  WHERE category_override IS NULL
    AND equipment_id IN (SELECT id FROM equipments WHERE type = 'water_heater')
    AND device_data_id IN (SELECT id FROM device_data WHERE category = 'temperature');
UPDATE data_bindings SET category_override = 'temperature_device'
  WHERE category_override IS NULL
    AND equipment_id IN (SELECT id FROM equipments WHERE type = 'ev_charger')
    AND device_data_id IN (SELECT id FROM device_data WHERE category = 'temperature');
UPDATE data_bindings SET category_override = 'pool_water_temperature'
  WHERE category_override IS NULL
    AND equipment_id IN (SELECT id FROM equipments WHERE type = 'pool_heat_pump')
    AND device_data_id IN (SELECT id FROM device_data WHERE category = 'temperature');
