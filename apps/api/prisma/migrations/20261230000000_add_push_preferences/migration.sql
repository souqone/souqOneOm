-- Push switches the user sets in the app. Both start on, so nobody's notifications change.
ALTER TABLE "users" ADD COLUMN     "pushMessagesEnabled" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "pushListingsEnabled" BOOLEAN NOT NULL DEFAULT true;
