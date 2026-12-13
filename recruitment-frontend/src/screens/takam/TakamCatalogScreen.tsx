import { Fragment, useState } from "react";
import type { ReactNode } from "react";
import { ErrorAlert, Notice, Options } from "../../components/FormFields";
import { LoadGate } from "../../components/LoadGate";
import { Badge, Button, Card, Heading, Input, Select, Table, Text } from "../../design-system/components";
import { useAction } from "../../hooks/useAction";
import { useForm } from "../../hooks/useForm";
import { useLoad } from "../../hooks/useLoad";
import {
  compareTakamCodes,
  getTakamInfo,
  resetTakamRole,
  syncTakamCatalog,
  takamRolesApi,
} from "../../services/entities";
import { POSITION_LEVEL_LABELS } from "../../types/position";
import type { TakamRole } from "../../types/takam";
import { formatCurrency } from "../../utils/format";
import {
  LEVEL_SHORT_LABELS,
  POSITION_LEVELS,
  clusterLabel,
  clustersOf,
  describeEdition,
  describeSyncResult,
  matchesSearch,
} from "./takamCatalog";
import "./TakamCatalogScreen.css";

type TakamCatalogScreenProps = {
  onEdit: (roleId: string) => void;
};

const Filter = ({ label, children }: { label: string; children: ReactNode }) => (
  <label className="takam__filter">
    <span className="rf-label">{label}</span>
    {children}
  </label>
);

const FORCE_CONFIRM =
  "לטעון מחדש את כל הקטלוג מהוראת התכ״ם?\nעריכות ידניות בכל התפקידים יוחלפו בנוסח שבקובץ הנתונים. משרות קיימות לא ישתנו.";

// מס"ד + שם + 4 עמודות רמה + פעולות, לשורת הפירוט שנפרשת על כל הרוחב
const COLUMN_COUNT = 3 + POSITION_LEVELS.length;

export function TakamCatalogScreen({ onEdit }: TakamCatalogScreenProps) {
  // כל התפקידים, גם הלא פעילים: הסינון בלקוח, כדי שהמתג "הצגת לא פעילים" יהיה מיידי
  const load = useLoad(async () => {
    const [roles, info] = await Promise.all([takamRolesApi.getAll(), getTakamInfo()]);
    return { roles: [...roles].sort(compareTakamCodes), info };
  });
  const filters = useForm({ cluster: "", search: "" });
  const [showInactive, setShowInactive] = useState(false);
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const [message, setMessage] = useState<string | null>(null);
  const action = useAction();

  const toggle = (roleId: string) =>
    setExpanded((previous) => {
      const next = new Set(previous);
      if (next.has(roleId)) next.delete(roleId);
      else next.add(roleId);
      return next;
    });

  const sync = (force: boolean) =>
    action.run(
      async () => {
        setMessage(null);
        const result = await syncTakamCatalog(force);
        setMessage(`${force ? "הקטלוג נטען מחדש" : "הסנכרון הושלם"}: ${describeSyncResult(result)}`);
        load.reload();
      },
      force ? FORCE_CONFIRM : undefined
    );

  const reset = (role: TakamRole) =>
    action.run(
      async () => {
        setMessage(null);
        await resetTakamRole(role._id);
        setMessage(`התפקיד ${role.code} · ${role.name} שוחזר לנוסח הוראת התכ״ם`);
        load.reload();
      },
      `להחזיר את "${role.code} · ${role.name}" לנוסח הוראת התכ״ם?\nהעריכות הידניות בתפקיד יימחקו.`
    );

  return (
    <LoadGate
      load={load}
      loadingText="טוען את קטלוג התכ״ם..."
      errorTitle="לא הצלחנו לטעון את קטלוג התכ״ם"
      action={{ label: "ניסיון נוסף", onClick: load.reload }}
    >
      {({ roles, info }) => {
        const clusters = clustersOf(roles);
        const visible = roles.filter(
          (role) =>
            (showInactive || role.active) &&
            (!filters.values.cluster || String(role.clusterNumber) === filters.values.cluster) &&
            matchesSearch(role, filters.values.search)
        );
        const visibleClusters = clusters.filter((cluster) =>
          visible.some((role) => role.clusterNumber === cluster.number)
        );
        const hasActiveFilters = Boolean(filters.values.cluster || filters.values.search || showInactive);
        const clearFilters = () => {
          filters.reset();
          setShowInactive(false);
        };

        return (
          <div className="page">
            <header className="page__header">
              <div>
                <Heading level={1}>קטלוג תכ״ם</Heading>
                <Text>{describeEdition(info.current)}</Text>
              </div>
              <div className="page__actions">
                <Button onClick={() => sync(false)} disabled={action.isRunning}>
                  {action.isRunning ? "מעדכן..." : "סנכרון מהוראת התכ״ם"}
                </Button>
                <Button variant="secondary" onClick={() => sync(true)} disabled={action.isRunning}>
                  טעינה מחדש של כל הקטלוג
                </Button>
              </div>
            </header>

            <div className="takam__block">
              <Card>
                <Heading level={3}>איך הקטלוג מתעדכן</Heading>
                <ul className="takam__about">
                  <li>
                    הודעת התכ״ם מתעדכנת מעת לעת. הקטלוג נטען מקובץ הנתונים שבשרת, וכשמגיעה מהדורה חדשה
                    התפקידים מתעדכנים בסנכרון (גם אוטומטית בעליית השרת). תפקיד שירד מההודעה מסומן כלא פעיל.
                  </li>
                  <li>
                    בתוך אותה מהדורה עריכות ידניות נשמרות, למשל עדכון תעריף שפורסם בנפרד. ״שחזור לנוסח
                    התכ״ם״ מבטל עריכה של תפקיד אחד, ו״טעינה מחדש״ מבטלת את כולן.
                  </li>
                  <li>
                    כל משרה שומרת עותק של התפקיד והמהדורה שלפיהם נפתחה, כך ששינוי בקטלוג לא משנה משרות
                    קיימות.
                  </li>
                </ul>
                <p className="takam__stats">
                  {info.activeRoles} תפקידים פעילים
                  {info.outdatedRoles > 0 && ` · ${info.outdatedRoles} ממהדורה ישנה`}
                </p>
              </Card>
            </div>

            {info.outdatedRoles > 0 && (
              <Notice>
                {info.outdatedRoles} תפקידים במסד הם ממהדורה ישנה מזו שבשרת (מהדורה {info.current.edition}).
                סנכרון מהוראת התכ״ם יעדכן אותם.
              </Notice>
            )}
            {message && <Notice>{message}</Notice>}
            <ErrorAlert message={action.error} />

            {roles.length === 0 ? (
              <Card>
                <Heading level={3}>הקטלוג ריק</Heading>
                <Text>עדיין לא נטענו תפקידים מהוראת התכ״ם. בלי קטלוג אי אפשר לשייך משרה לתפקיד.</Text>
                <div className="takam__state-actions">
                  <Button onClick={() => sync(false)} disabled={action.isRunning}>
                    טעינת הקטלוג מהוראת התכ״ם
                  </Button>
                </div>
              </Card>
            ) : (
              <>
                <div className="takam__filters">
                  <Filter label="אשכול">
                    <Select value={filters.values.cluster} onChange={(e) => filters.set("cluster", e.target.value)}>
                      <Options
                        options={clusters.map((cluster) => ({
                          value: String(cluster.number),
                          label: clusterLabel(cluster),
                        }))}
                        placeholder="כל האשכולות"
                      />
                    </Select>
                  </Filter>
                  <Filter label="חיפוש לפי מס״ד, שם או כינוי">
                    <Input
                      type="search"
                      value={filters.values.search}
                      placeholder="לדוגמה: 2.3, מפתח, DevOps"
                      onChange={(e) => filters.set("search", e.target.value)}
                    />
                  </Filter>
                  <label className="takam__check">
                    <input
                      type="checkbox"
                      checked={showInactive}
                      onChange={(e) => setShowInactive(e.target.checked)}
                    />
                    הצגת תפקידים לא פעילים
                  </label>
                </div>

                <p className="takam__count">
                  {visible.length} מתוך {roles.length} תפקידים
                </p>

                {visible.length === 0 ? (
                  <Card>
                    <Heading level={3}>אין תפקידים שמתאימים לסינון</Heading>
                    <Text>נסו לשנות את החיפוש או לנקות את הסינון.</Text>
                    <div className="takam__state-actions">
                      <Button variant="secondary" onClick={clearFilters}>
                        ניקוי סינון
                      </Button>
                    </div>
                  </Card>
                ) : (
                  visibleClusters.map((cluster) => (
                    <div className="takam__block" key={cluster.number}>
                      <Card>
                        <div className="takam__cluster-title">
                          <Heading level={3}>אשכול {clusterLabel(cluster)}</Heading>
                        </div>
                        <Table>
                          <thead>
                            <tr>
                              <th>מס״ד</th>
                              <th>תפקיד</th>
                              {POSITION_LEVELS.map((level) => (
                                <th key={level} className="takam__rate">
                                  {LEVEL_SHORT_LABELS[level]}
                                </th>
                              ))}
                              <th>פעולות</th>
                            </tr>
                          </thead>
                          <tbody>
                            {visible
                              .filter((role) => role.clusterNumber === cluster.number)
                              .map((role) => {
                                const isOpen = expanded.has(role._id);
                                return (
                                  <Fragment key={role._id}>
                                    <tr
                                      className={`takam__row${role.active ? "" : " takam__row--inactive"}`}
                                      onClick={() => toggle(role._id)}
                                    >
                                      <td className="num takam__code">{role.code}</td>
                                      <td className="takam__name">
                                        <button
                                          type="button"
                                          className="takam__toggle"
                                          aria-expanded={isOpen}
                                          onClick={(e) => {
                                            e.stopPropagation();
                                            toggle(role._id);
                                          }}
                                        >
                                          <span className="takam__chevron" aria-hidden>
                                            {isOpen ? "▾" : "◂"}
                                          </span>
                                          {role.name}
                                        </button>
                                        <RoleBadges role={role} currentEdition={info.current.edition} />
                                      </td>
                                      {POSITION_LEVELS.map((level) => {
                                        const found = role.levels.find((l) => l.level === level);
                                        return (
                                          <td key={level} className="num takam__rate">
                                            {found ? formatCurrency(found.maxHourlyRate) : "—"}
                                          </td>
                                        );
                                      })}
                                      <td>
                                        <div className="page__actions takam__actions">
                                          <Button
                                            variant="secondary"
                                            onClick={(e) => {
                                              e.stopPropagation();
                                              onEdit(role._id);
                                            }}
                                          >
                                            עריכה
                                          </Button>
                                          <Button
                                            variant="secondary"
                                            disabled={action.isRunning}
                                            onClick={(e) => {
                                              e.stopPropagation();
                                              reset(role);
                                            }}
                                          >
                                            שחזור לנוסח התכ״ם
                                          </Button>
                                        </div>
                                      </td>
                                    </tr>
                                    {isOpen && (
                                      <tr className="takam__details-row">
                                        <td colSpan={COLUMN_COUNT}>
                                          <RoleDetails role={role} />
                                        </td>
                                      </tr>
                                    )}
                                  </Fragment>
                                );
                              })}
                          </tbody>
                        </Table>
                      </Card>
                    </div>
                  ))
                )}
              </>
            )}

            {hasActiveFilters && roles.length > 0 && (
              <div className="takam__footer">
                <Button variant="secondary" onClick={clearFilters}>
                  ניקוי סינון
                </Button>
              </div>
            )}
          </div>
        );
      }}
    </LoadGate>
  );
}

function RoleBadges({ role, currentEdition }: { role: TakamRole; currentEdition: number }) {
  const isOutdated = role.edition < currentEdition;
  if (!role.requiresProcurementApproval && role.active && !isOutdated) return null;
  return (
    <span className="takam__badges">
      {role.requiresProcurementApproval && <Badge tone="pending">דורש אישור מינהל הרכש</Badge>}
      {!role.active && <Badge tone="cancelled">לא פעיל</Badge>}
      {isOutdated && <Badge tone="draft">מהדורה ישנה ({role.edition})</Badge>}
    </span>
  );
}

/** הפירוט שנפרש מתחת לשורה: מה שמשרה תקבל כתנאי סף כשתיפתח לפי התפקיד */
function RoleDetails({ role }: { role: TakamRole }) {
  const levels = [...role.levels].sort(
    (a, b) => POSITION_LEVELS.indexOf(a.level) - POSITION_LEVELS.indexOf(b.level)
  );
  return (
    <div className="takam-details">
      {(role.aliases?.length ?? 0) > 0 && (
        <p className="takam-details__meta">כינויים לזיהוי במפ״ל: {role.aliases?.join(", ")}</p>
      )}

      <div className="takam-details__levels">
        {levels.map((level) => (
          <section className="takam-details__level" key={level.level}>
            <h4 className="takam-details__heading">
              {POSITION_LEVEL_LABELS[level.level]} · עד {formatCurrency(level.maxHourlyRate)} לשעה
            </h4>
            {level.ceilingHourlyRate != null && (
              <p className="takam-details__meta">תעריף גג: {formatCurrency(level.ceilingHourlyRate)}</p>
            )}
            {level.description && <p className="takam-details__text">{level.description}</p>}
            {level.experience && (
              <p className="takam-details__text">
                <strong>ניסיון: </strong>
                {level.experience}
              </p>
            )}
          </section>
        ))}
      </div>

      {role.educationOptions.length > 0 && (
        <>
          <h4 className="takam-details__heading">השכלה — אחת מהחלופות</h4>
          <ul className="takam-details__list">
            {role.educationOptions.map((option, index) => (
              <li key={index}>
                <span>{option.text}</span>
                <span className="takam-details__chips" aria-label="רמות">
                  {option.levels.map((level) => (
                    <span className="takam-chip" key={level}>
                      {LEVEL_SHORT_LABELS[level]}
                    </span>
                  ))}
                </span>
              </li>
            ))}
          </ul>
        </>
      )}

      {role.notes.length > 0 && (
        <>
          <h4 className="takam-details__heading">הערות</h4>
          <ul className="takam-details__list">
            {role.notes.map((note, index) => (
              <li key={index}>{note}</li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
