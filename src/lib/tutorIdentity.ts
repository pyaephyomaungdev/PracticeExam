/**
 * The tutor's name, in one place.
 *
 * It appears in the chat header, the speaker label on every reply, the tool rail, and the system
 * prompt that tells the model who it is. Keeping the string here means renaming the tutor is a
 * one-line change rather than a hunt through five files — and it stops the header and the model's
 * self-description from drifting apart.
 */
export const TUTOR_NAME = 'Tutor Q';

/** Short form for the speaker label above a reply. */
export const TUTOR_SPEAKER = 'TUTOR Q';

/** What the student is called in their own messages. */
export const STUDENT_SPEAKER = 'YOU';
