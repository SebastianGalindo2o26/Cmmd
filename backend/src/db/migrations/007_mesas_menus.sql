ALTER TABLE mesas ADD COLUMN activo BOOLEAN NOT NULL DEFAULT true;

ALTER TABLE productos ADD COLUMN menus TEXT[] NOT NULL DEFAULT ARRAY['almuerzo_cena']::TEXT[];
ALTER TABLE productos ADD CONSTRAINT productos_menus_validos CHECK (
  cardinality(menus) BETWEEN 1 AND 2
  AND menus <@ ARRAY['desayuno', 'almuerzo_cena']::TEXT[]
  AND array_position(menus, NULL) IS NULL
  AND (cardinality(menus) = 1 OR menus[1] <> menus[2])
);
