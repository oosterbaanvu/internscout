ALTER TABLE applications ADD COLUMN education_level TEXT;

UPDATE applications SET education_level = UPPER(level);

ALTER TABLE applications DROP COLUMN level;
