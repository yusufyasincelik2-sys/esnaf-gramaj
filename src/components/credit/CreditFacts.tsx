import type { Customer } from '../../db';
import { formatKurus } from '../../domain/money';
import {
  getUnpaidAge,
  isLimitExceeded,
  LONG_OVERDUE_DAYS,
  OVERDUE_DAYS,
  type CustomerCredit,
} from '../../services/creditService';
import { formatDayTr } from '../../utils/date';

/** How long the oldest debt has waited, the last payment and the limit state of one customer. */
export function CreditFacts(props: {
  customer: Customer;
  credit: CustomerCredit | undefined;
  today: string;
  showLimit?: boolean;
}) {
  const { customer, credit, today, showLimit = false } = props;
  const age = getUnpaidAge(credit, today);
  const exceeded = isLimitExceeded(customer, credit?.balanceKurus ?? 0);
  const limit = customer.creditLimitKurus;
  const hasLimitText = showLimit && limit !== undefined;
  if (age === undefined && !credit?.lastPaymentDay && !exceeded && !hasLimitText) return null;

  const ageClass =
    age === undefined || age < OVERDUE_DAYS ? undefined : age < LONG_OVERDUE_DAYS ? 'pill-warn' : 'pill-cancel';
  return (
    <div className="list-sub credit-facts">
      {age !== undefined && (
        <span className={ageClass}>{age === 0 ? 'Borç bugünden' : `${age} gündür ödenmedi`}</span>
      )}
      {credit?.lastPaymentDay && <span>Son ödeme: {formatDayTr(credit.lastPaymentDay)}</span>}
      {hasLimitText && <span>Limit: {formatKurus(limit)}</span>}
      {exceeded && <span className="pill-cancel">Limit aşıldı</span>}
    </div>
  );
}
