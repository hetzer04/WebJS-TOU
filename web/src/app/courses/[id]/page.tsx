import { CourseDetailView } from '@/components/CourseDetailView';

// Server Component страницы курса (раздел 8.7 ТЗ)
export default function CoursePage({
  params,
}: {
  params: { id: string };
}) {
  return <CourseDetailView courseId={params.id} />;
}
