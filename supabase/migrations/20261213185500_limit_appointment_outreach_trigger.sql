-- Record-only corrections must not stop unrelated outreach. Keep the booking
-- guard on inserts and on the scheduling fields the guard actually reads.
drop trigger if exists gap_outreach_booking_stop on public.ops_appointments;
create trigger gap_outreach_booking_stop
  after insert or update of status, is_subcontracted, customer_id,
    appointment_date, assigned_staff_user_id, start_time, end_time
  on public.ops_appointments for each row
  execute function public.stop_gap_outreach_on_booking();
