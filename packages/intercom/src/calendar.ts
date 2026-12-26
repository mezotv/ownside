import { quietly } from "@ownside/core/async";
import { fieldsOf, isText, listOf, textOf } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";
import type { MessageAction, MessageCard } from "@ownside/widget/chat";

import { idOf } from "./data.js";
import { actionKinds } from "./parts.js";
import type { Services } from "./services.js";

const lastMonth = 11;

interface Booking {
  /** Months from now that the visitor looks at. */
  offset: number;
  /** Free times per month. The service may also send all of them at once. */
  months: Map<number, string[]>;
  loading: boolean;
  day?: string | undefined;
  time?: string | undefined;
  status: "booked" | "booking" | "failed" | "idle" | "taken" | "unavailable";
  fixed: boolean;
}

const action = (
  kind: string,
  label: string,
  selected?: boolean
): MessageAction => ({
  id: `${actionKinds.calendar}:${kind}`,
  label,
  ...(selected !== undefined && { selected }),
});
const dayOf = (time: string) => {
  const date = new Date(time);
  return `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;
};
const slotsOf = (value: Value) =>
  listOf(value)
    .filter(isText)
    .filter((time) => Date.parse(time) > Date.now())
    .toSorted((left, right) => Date.parse(left) - Date.parse(right));

export interface CalendarHandlers {
  /** The open conversation. */
  conversation: () => string | undefined;
  draw: () => void;
}

/** A message in which the visitor picks a day and a time for a meeting. */
export const createCalendar = (
  { analytics, data, emit, labels, metrics, session, signal }: Services,
  { conversation, draw }: CalendarHandlers
) => {
  const bookings = new Map<string, Booking>();
  const displayed = new Set<string>();
  const locale = () => textOf(data.user.locale) ?? "en";
  const format = (time: string, options: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat(locale(), options).format(new Date(time));

  // oxlint-disable-next-line sort-keys -- The service receives the fields in this order.
  const facts = (id: string, part: Fields, booking: Booking): Fields => ({
    conversation_id: id,
    part_id: idOf(part.id),
    is_fin_messenger: false,
    slot_count: new Set([...booking.months.values()].flat()).size,
    event_type_name: fieldsOf(part.calendar_card_content).event_type_name,
  });
  const report = (
    event: string,
    object: string,
    id: string,
    part: Fields,
    booking: Booking
  ) => {
    metrics.add([event, object, "messenger", "in_conversation"], {
      ...facts(id, part, booking),
      ...(booking.time && {
        selected_date: booking.time.slice(0, 10),
        selected_time_iso: booking.time,
      }),
    });
  };

  const viewed = (id: string, part: Fields, booking: Booking) => {
    report("viewed", "calendar_card", id, part, booking);
    if (!displayed.has(id)) {
      displayed.add(id);
      emit("calendar", id);
      analytics({ conversation: id, name: "Calendar Displayed" });
    }
  };

  const fetchMonth = async (id: string, part: Fields, booking: Booking) => {
    if (
      booking.fixed ||
      booking.loading ||
      booking.months.has(booking.offset)
    ) {
      return;
    }
    const { offset } = booking;
    booking.loading = true;
    draw();
    const answer = await session.read("/meeting/availability", {
      conversation_id: id,
      month_offset: offset,
    });
    booking.loading = false;
    if (signal.aborted) {
      return;
    }
    if (answer) {
      const first = !booking.months.size;
      booking.months.set(offset, slotsOf(answer.available_slots));
      if (answer.result === "cannot_book") {
        booking.status = "unavailable";
      } else if (first && booking.months.get(offset)?.length) {
        viewed(id, part, booking);
      }
    }
    draw();
  };
  const bookingOf = (part: Fields) => {
    const key = idOf(part.id);
    const known = bookings.get(key);
    if (known) {
      return known;
    }
    const card = fieldsOf(part.calendar_card_content);
    const fixed = Array.isArray(card.available_slots);
    const booked = card.booked === true;
    const all = listOf(card.available_slots).filter(isText);
    const booking: Booking = {
      fixed,
      loading: false,
      months: new Map(fixed ? [[0, booked ? all : slotsOf(all)]] : []),
      offset: 0,
      status: booked ? "booked" : "idle",
      time: booked ? all[0] : undefined,
    };
    bookings.set(key, booking);
    const id = conversation();
    if (id && !booked) {
      if (!fixed) {
        void fetchMonth(id, part, booking);
      } else if (booking.months.get(0)?.length) {
        viewed(id, part, booking);
      }
    }
    return booking;
  };

  const book = async (id: string, part: Fields, booking: Booking) => {
    const { time } = booking;
    if (!time || booking.status === "booking") {
      return;
    }
    report("clicked", "calendar_card_cta", id, part, booking);
    booking.status = "booking";
    draw();
    const started = performance.now();
    const answer = await quietly(
      session.send("/meeting/book", { conversation_id: id, start_time: time })
    );
    if (signal.aborted) {
      return;
    }
    const value = fieldsOf(answer?.ok ? answer.value : undefined);
    if (value.success === true) {
      booking.status = "booked";
      if (!fieldsOf(value.booking).existing_meeting) {
        metrics.add(
          [
            "completed",
            "calendar_card_booking",
            "messenger",
            "in_conversation",
          ],
          // oxlint-disable-next-line sort-keys -- The service receives the fields in this order.
          {
            ...facts(id, part, booking),
            selected_date: time.slice(0, 10),
            selected_time_iso: time,
            booking_duration_ms: Math.round(performance.now() - started),
          }
        );
        emit("meeting", id);
        analytics({ conversation: id, name: "Booking Made" });
      }
    } else if (value.slot_conflict) {
      booking.status = "taken";
      booking.day = undefined;
      booking.time = undefined;
      if (value.result === "refetch") {
        booking.fixed = false;
        booking.months.clear();
        void fetchMonth(id, part, booking);
      }
    } else {
      booking.status =
        value.result === "cannot_book" ? "unavailable" : "failed";
    }
    draw();
  };

  const notes: Record<Booking["status"], string> = {
    booked: labels.meetingBooked,
    booking: labels.loading,
    failed: labels.formError,
    idle: "",
    taken: labels.meetingTaken,
    unavailable: labels.meetingUnavailable,
  };

  return {
    act(part: Fields, [kind = "", ...rest]: string[]) {
      const id = conversation();
      const booking = bookingOf(part);
      const value = rest.join(":");
      if (!id) {
        return;
      }
      if (kind === "book") {
        void book(id, part, booking);
        return;
      }
      booking.status = "idle";
      if (kind === "day") {
        booking.day = value;
        booking.time = undefined;
      } else if (kind === "days") {
        booking.day = undefined;
        booking.time = undefined;
      } else if (kind === "time") {
        booking.time = booking.time === value ? undefined : value;
      } else {
        booking.offset += kind === "next" ? 1 : -1;
        void fetchMonth(id, part, booking);
      }
      draw();
    },
    /** Draw the calendar of one part. */
    card(part: Fields): MessageCard {
      const booking = bookingOf(part);
      const { day, loading, offset, status, time } = booking;
      const slots = booking.months.get(offset) ?? [];
      const times = slots.filter((slot) => dayOf(slot) === day);
      const open = !["booked", "booking", "unavailable"].includes(status);
      const actions: MessageAction[] = [];
      if (open && day) {
        actions.push(
          action("days", labels.back),
          ...times.map((slot) =>
            action(
              `time:${slot}`,
              format(slot, { hour: "numeric", minute: "2-digit" }),
              slot === time
            )
          )
        );
        if (time) {
          actions.push(action("book", labels.meetingConfirm));
        }
      } else if (open) {
        const days = new Map(slots.map((slot) => [dayOf(slot), slot]));
        actions.push(
          ...[...days].map(([key, slot]) =>
            action(
              `day:${key}`,
              format(slot, { day: "numeric", month: "long", year: "numeric" })
            )
          )
        );
        if (!booking.fixed && offset > 0) {
          actions.push(action("previous", labels.previous));
        }
        if (!booking.fixed && offset < lastMonth) {
          actions.push(action("next", labels.next));
        }
      }
      const chosen =
        time && status !== "taken"
          ? format(time, { dateStyle: "full", timeStyle: "short" })
          : "";
      const empty = open && !slots.length && !loading ? labels.meetingNone : "";
      return {
        actions,
        description: [notes[status], loading ? labels.loading : empty, chosen]
          .filter(Boolean)
          .join(" "),
        title:
          textOf(fieldsOf(part.calendar_card_content).event_type_name) ??
          labels.meeting,
      };
    },
  };
};
