-- Fewer rows read (D1's free tier counts them).
--
-- A room's version goes up whenever what a screen shows changes, so a poll can ask
-- "anything new since version N?" and, most of the time, be answered from one row.
-- Triggers keep it up to date, so no write can forget it. Two things don't count: "last
-- seen" times (screens refresh fully now and then, for who's online), and players handing
-- in a drawing, fake title or vote, which only change the ✓ marks (see `games.done`).
ALTER TABLE rooms ADD COLUMN version INTEGER NOT NULL DEFAULT 0;

-- The scores of the drawings revealed so far (JSON array by seat), added up as each reveal
-- ends, so polls don't read every vote of the game to work them out.
ALTER TABLE games ADD COLUMN scores TEXT;

-- The players' names when the game started (JSON array by seat): shown for players who
-- have left since, without looking them up on every poll.
ALTER TABLE games ADD COLUMN names TEXT;

CREATE TRIGGER room_version_members_in AFTER INSERT ON room_members BEGIN
  UPDATE rooms SET version = version + 1 WHERE id = NEW.room_id;
END;

CREATE TRIGGER room_version_members_out AFTER DELETE ON room_members BEGIN
  UPDATE rooms SET version = version + 1 WHERE id = OLD.room_id;
END;

CREATE TRIGGER room_version_room AFTER UPDATE OF status, host_id, rounds, pack, pace, game_id ON rooms BEGIN
  UPDATE rooms SET version = version + 1 WHERE id = NEW.id;
END;

CREATE TRIGGER room_version_rename AFTER UPDATE OF nickname ON players BEGIN
  UPDATE rooms SET version = version + 1 WHERE id IN (SELECT room_id FROM room_members WHERE player_id = NEW.id);
END;

CREATE TRIGGER room_version_game AFTER UPDATE OF round, phase, step, status ON games BEGIN
  UPDATE rooms SET version = version + 1 WHERE id = NEW.room_id;
END;

-- Who has done what the phase asks (drawn, written a fake title, voted): a JSON array of
-- seats, kept by triggers and read with the version, so a poll can update the ✓ marks
-- without reading the room. It empties when the game moves on.
ALTER TABLE games ADD COLUMN done TEXT NOT NULL DEFAULT '[]';

CREATE TRIGGER game_done_reset AFTER UPDATE OF round, phase, step ON games BEGIN
  UPDATE games SET done = '[]' WHERE id = NEW.id;
END;

CREATE TRIGGER game_done_drawing AFTER INSERT ON drawings BEGIN
  UPDATE games SET done = json_insert(done, '$[#]', NEW.seat) WHERE id = NEW.game_id;
END;

CREATE TRIGGER game_done_fib AFTER INSERT ON fibs BEGIN
  UPDATE games SET done = json_insert(done, '$[#]', NEW.seat) WHERE id = NEW.game_id;
END;

CREATE TRIGGER game_done_vote AFTER INSERT ON votes BEGIN
  UPDATE games SET done = json_insert(done, '$[#]', NEW.seat) WHERE id = NEW.game_id;
END;
