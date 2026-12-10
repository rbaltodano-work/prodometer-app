-- The colour of a project's folder icon, chosen from a fixed list of names. The interface
-- turns each name into a colour; the database never holds a colour value itself.
-- Existing projects keep the folder colour they had, blue.

ALTER TABLE project ADD COLUMN color TEXT NOT NULL DEFAULT 'blue'
  CHECK (color IN ('blue','teal','green','yellow','orange','red','pink','purple','grey'));
