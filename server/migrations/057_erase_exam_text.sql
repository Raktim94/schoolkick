-- A deletion request also clears the free text on an exam registration: accommodations can describe a disability.
grant update (accommodations, override_reason) on exam_registrations to campusos_app;
