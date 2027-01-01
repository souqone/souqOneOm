export const DRIVE_TYPES = ['FWD', 'RWD', 'AWD', '4WD'] as const;

export type DriveType = (typeof DRIVE_TYPES)[number];

export const DRIVE_TYPE_LABELS: Record<DriveType, string> = {
  FWD: 'دفع أمامي (FWD)',
  RWD: 'دفع خلفي (RWD)',
  AWD: 'دفع كلي (AWD)',
  '4WD': 'دفع رباعي (4WD)',
};
