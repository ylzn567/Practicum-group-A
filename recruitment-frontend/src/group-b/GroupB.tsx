// נקודת החיבור של מסכי קבוצה ב׳ ל-App.tsx: הנתיבים שלהם וה-Providers שהם צריכים.
import { useCallback, type ReactNode } from "react";
import { Navigate, useParams } from "react-router-dom";
import "@group-b/shared/layout.css";
import { AuthProvider } from "@group-b/auth/AuthProvider";
import { ReferenceDataProvider } from "@group-b/integrations/ReferenceDataProvider";
import { EvaluationProvider } from "@group-b/integrations/EvaluationProvider";
import { evaluationServices, groupBSession, loadGroupAOptions } from "@group-b/integrations/group-a";
import { candidatePoolDestination } from "@group-b/features/applications/application-fields";
import { CandidatesPage } from "@group-b/features/candidates/CandidatesPage";
import { CandidateFormPage } from "@group-b/features/candidates/CandidateFormPage";
import { CandidateDetailsPage } from "@group-b/features/candidates/CandidateDetailsPage";
import { ApplicationsPage } from "@group-b/features/applications/ApplicationsPage";
import { ApplicationImportPage } from "@group-b/features/applications/ApplicationImportPage";
import { ApplicationFormPage } from "@group-b/features/applications/ApplicationFormPage";
import { ApplicationDetailsPage } from "@group-b/features/applications/ApplicationDetailsPage";
import { EvaluationPage } from "@group-b/features/evaluations/EvaluationPage";
import { TenderSummaryPage } from "@group-b/features/tender-summary/TenderSummaryPage";

export function GroupBProviders({ user, children }: { user: { _id: string; name: string } | null; children: ReactNode }) {
  const loadSession = useCallback(async () => groupBSession(user), [user]);
  return (
    <AuthProvider loadSession={loadSession}>
      <ReferenceDataProvider loadOptions={loadGroupAOptions}>
        <EvaluationProvider services={evaluationServices}>{children}</EvaluationProvider>
      </ReferenceDataProvider>
    </AuthProvider>
  );
}

function CandidatePoolPage() {
  return <Navigate replace to={candidatePoolDestination(useParams().positionId)} />;
}

/** הנתיבים מהמאגר של קבוצה ב׳, בלי דף הבית ורשימת המשרות שלהם: את אלה מספקים המסכים של קבוצה א׳ */
export const GROUP_B_ROUTES: { path: string; element: ReactNode }[] = [
  { path: "/positions/:positionId/import", element: <ApplicationImportPage /> },
  { path: "/positions/:positionId/candidates", element: <ApplicationsPage /> },
  { path: "/positions/:positionId/tender-summary", element: <TenderSummaryPage /> },
  { path: "/positions/:positionId/candidate-pool", element: <CandidatePoolPage /> },
  { path: "/candidates", element: <CandidatesPage /> },
  { path: "/candidates/new", element: <CandidateFormPage /> },
  { path: "/candidates/:candidateId/edit", element: <CandidateFormPage /> },
  { path: "/candidates/:candidateId", element: <CandidateDetailsPage /> },
  { path: "/applications", element: <ApplicationsPage /> },
  { path: "/applications/new", element: <ApplicationFormPage /> },
  { path: "/applications/:applicationId/edit", element: <ApplicationFormPage /> },
  { path: "/applications/:applicationId", element: <ApplicationDetailsPage /> },
  { path: "/applications/:applicationId/evaluation", element: <EvaluationPage /> },
];
