import { AssignmentDetailView } from '@/components/AssignmentDetailView';

// Server Component страницы задания (раздел 8.7 ТЗ)
export default function AssignmentPage({
  params,
}: {
  params: { id: string };
}) {
  return <AssignmentDetailView assignmentId={params.id} />;
}
