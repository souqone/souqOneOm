export const DRIVE_TYPES = ['FWD', 'RWD', 'AWD', '4WD'] as const;

export type DriveType = (typeof DRIVE_TYPES)[number];
