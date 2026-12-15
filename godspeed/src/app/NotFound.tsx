import { Link } from 'react-router-dom';
import { Compass } from 'lucide-react';
import { Button, EmptyState } from '@/components/ui';

export function NotFound() {
  return (
    <EmptyState icon={Compass} title="That page doesn’t exist" action={<Link to="/"><Button variant="primary">Back to Command Centre</Button></Link>}>
      The link may be out of date.
    </EmptyState>
  );
}
