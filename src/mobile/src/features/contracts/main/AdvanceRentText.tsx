import React from 'react';
import type { AdvanceRentSummary } from '../../../../../../packages/client-core/src/advanceRent';
import { AdvanceRentDetails } from './AdvanceRentDetails';

export function AdvanceRentText({ summary }: { summary: AdvanceRentSummary }) {
  return <AdvanceRentDetails summary={summary} agreement />;
}
