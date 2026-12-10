import { CourseReportView } from '@/components/CourseReportView';

// Server Component страницы отчета курса
export default function CourseReportPage({
  params,
}: {
  params: { id: string };
}) {
  return <CourseReportView courseId={params.id} />;
}
