import type { CharacterIdentity } from '@companion/contracts';
import { GroupedList, SectionHeader } from '../ui/primitives';

export function ProfileTab({ identity }: { identity: CharacterIdentity }) {
  return (
    <div className="space-y-5 stagger-children">
      <div className="rounded-3xl border border-line bg-surface p-5 shadow-[var(--shadow-card)]">
        <div className="flex items-center gap-4">
          <img
            src={identity.avatarUrl}
            alt={identity.fullName}
            className="size-20 shrink-0 rounded-2xl border border-line object-cover"
          />
          <div className="min-w-0">
            <h2 className="text-[19px] font-semibold leading-tight text-main">
              {identity.fullName}, {identity.age}
            </h2>
            <p className="mt-1 text-[13px] text-muted">
              {identity.district}, {identity.city}
            </p>
            <p className="mt-1 text-[12.5px] text-subtle">{identity.occupation}</p>
          </div>
        </div>
        <p className="mt-4 text-[13.5px] leading-relaxed text-muted">{identity.biography}</p>
      </div>

      <div>
        <SectionHeader title="Характер и привычки" />
        <GroupedList>
          <div className="p-4">
            <p className="mb-2 text-[13px] font-semibold text-main">Устойчивые черты</p>
            <ul className="space-y-1.5 text-[13px] text-muted">
              {identity.stableTraits.map((trait) => (
                <li key={trait}>{trait}</li>
              ))}
            </ul>
          </div>
          <div className="p-4">
            <p className="mb-2 text-[13px] font-semibold text-main">Привычки</p>
            <ul className="space-y-1.5 text-[13px] text-muted">
              {identity.habits.map((habit) => (
                <li key={habit}>{habit}</li>
              ))}
            </ul>
          </div>
          <div className="p-4">
            <p className="mb-2 text-[13px] font-semibold text-main">Интересы</p>
            <p className="text-[13px] leading-relaxed text-muted">{identity.interests.join(' · ')}</p>
          </div>
          <div className="p-4">
            <p className="mb-2 text-[13px] font-semibold text-main">Распорядок</p>
            <div className="space-y-1.5 text-[13px] text-muted">
              {identity.dailyRoutine.map((slot) => (
                <p key={slot.timeOfDay}>
                  <span className="font-medium text-main">{slot.timeOfDay}: </span>
                  {slot.activity}
                </p>
              ))}
            </div>
          </div>
        </GroupedList>
      </div>

      <div>
        <SectionHeader title="Друзья" />
        <GroupedList>
          {identity.friends.map((friend) => (
            <div key={friend.id} className="p-4">
              <div className="flex items-baseline justify-between gap-2">
                <p className="text-[14.5px] font-semibold text-main">{friend.name}</p>
                <span className="text-[12px] text-subtle">{friend.role}</span>
              </div>
              <p className="mt-1.5 text-[13px] text-muted">
                {friend.relationship}. {friend.personality}.
              </p>
              <p className="mt-2 text-[12.5px] text-main">{friend.currentStatus}</p>
            </div>
          ))}
        </GroupedList>
      </div>
    </div>
  );
}
