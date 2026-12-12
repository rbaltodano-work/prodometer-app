-- The icon and colour of a workspace. The icon is chosen from a fixed list of names. The interface turns each name
-- into a drawing; the database never holds an image.
--
-- NULL means no icon has been chosen: the workspace then shows the icon that suits its name
-- (Work, Personal, ...), worked out by the core when it is read. So workspaces that exist
-- already need no change, and renaming one that has no chosen icon changes its icon too.

ALTER TABLE workspace ADD COLUMN icon TEXT
  CHECK (icon IS NULL OR icon IN ('briefcase','building','home','user','users','laptop','code','wrench','rocket',
                                  'flask','book','school','palette','camera','heart','star','leaf','globe','cart','plane'));

-- The colour the icon is drawn in, chosen from the same names as a project's folder colour.
-- NULL means none chosen: the icon is drawn in the ordinary text colour.

ALTER TABLE workspace ADD COLUMN color TEXT
  CHECK (color IS NULL OR color IN ('blue','teal','green','yellow','orange','red','pink','purple','grey'));
