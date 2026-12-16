ALTER TABLE applications ADD COLUMN phone TEXT;
ALTER TABLE applications ADD COLUMN experience TEXT;

-- Studenten beschrijven zelf wat voor plek ze zoeken in plaats van een vaste keuzelijst.
ALTER TABLE applications ADD COLUMN placement_kind TEXT NOT NULL DEFAULT '';
UPDATE applications SET placement_kind = placement_type;
ALTER TABLE applications DROP COLUMN placement_type;
ALTER TABLE applications RENAME COLUMN placement_kind TO placement_type;
