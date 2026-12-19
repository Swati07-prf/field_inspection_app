const labels = {
  assigned: 'Assigned',
  in_progress: 'In progress',
  submitted: 'Awaiting review',
  approved: 'Approved',
  rejected: 'Correction requested',
  pending: 'Pending sync',
  syncing: 'Syncing',
  synced: 'Synced',
  failed: 'Sync failed',
  conflict: 'Conflict',
}

export default function StatusBadge({ status }) {
  return <span className={`status-pill status-${status || 'assigned'}`}>{labels[status] || status || 'Unknown'}</span>
}
