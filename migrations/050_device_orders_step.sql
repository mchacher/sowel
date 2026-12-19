-- Spec 236: a numeric order's resolution (e.g. a setpoint settable to 0.1 °C).
-- NULL = not declared; the UI then steps by its default.
ALTER TABLE device_orders ADD COLUMN step_value REAL;
