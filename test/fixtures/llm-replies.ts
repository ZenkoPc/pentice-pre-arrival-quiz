// LLM replies about the Harbor Lofts "Parking" section (synthetic content),
// one valid pair and one malformed question per failure the checks must catch.

export const validSingle = {
  text: 'How much does a garage parking spot cost?',
  options: [
    '$18 per night',
    '$25 per night',
    '$40 per night',
    'It is included in the reservation',
  ],
  correct_indices: [0],
  is_multi: false,
  category: 'parking',
  // Spans a wrapped bullet and drops the ** of the source.
  source_quote: 'A spot must be booked in advance and costs $18 per night',
};

export const validMulti = {
  text: 'Which statements about the garage are true?',
  options: [
    'It has 8 parking spots',
    'Vehicles taller than 2.0 m do not fit',
    'Spots are included in every reservation',
    'It is on level B3',
  ],
  correct_indices: [0, 1],
  is_multi: true,
  category: 'parking',
  // Spans two bullets, as the prompt asks for multi-answer questions.
  source_quote:
    'The building has 8 parking spots in the garage on level B1. A spot must be booked in advance and costs $18 per night; it is not included in the reservation. Vehicles taller than 2.0 m do not fit in the garage.',
};

export const threeOptions = {
  ...validSingle,
  options: ['$18 per night', '$25 per night', '$40 per night'],
};

export const quoteNotInSection = {
  ...validSingle,
  source_quote: 'Guests may park in the garage for free on weekends.',
};

export const missingQuote = {
  text: validSingle.text,
  options: validSingle.options,
  correct_indices: validSingle.correct_indices,
  is_multi: validSingle.is_multi,
  category: validSingle.category,
};

export const wrongNumber = {
  ...validSingle,
  options: [
    '$20 per night',
    '$25 per night',
    '$40 per night',
    'It is included in the reservation',
  ],
};
