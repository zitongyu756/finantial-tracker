// Payment frequencies, in the same order the API accepts them.
export const FREQUENCY_OPTIONS = [
  { value: 'daily', label: 'Daily' },
  { value: 'weekly', label: 'Weekly' },
  { value: 'biweekly', label: 'Biweekly' },
  { value: 'monthly', label: 'Monthly' },
  { value: 'quarterly', label: 'Quarterly' },
  { value: 'semiannually', label: 'Semiannually' },
  { value: 'annually', label: 'Annually' },
];

export const frequencyLabel = (value) =>
  (FREQUENCY_OPTIONS.find((o) => o.value === value) || FREQUENCY_OPTIONS[3]).label;
