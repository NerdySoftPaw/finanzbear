-- Language of a user ('de' / 'en'; NULL = not set yet, German): push notifications,
-- reminders and server messages that are not answers to a request.
ALTER TABLE users ADD COLUMN lang TEXT;
