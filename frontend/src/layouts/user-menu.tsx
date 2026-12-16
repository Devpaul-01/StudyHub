import { ChevronDown, LogOut, Monitor, Moon, Sun } from 'lucide-react'
import { Link, useNavigate } from 'react-router'
import { UserAvatar } from '@/components/ui/avatar'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { logout } from '@/core/auth/auth-service'
import { useAuth } from '@/core/auth/use-auth'
import { useTheme } from '@/core/theme/theme'
import { useRegistry } from '@/app/registry-context'
import { AUTH_PATHS } from '@/core/auth/paths'

export function UserMenu() {
  const { user } = useAuth()
  const { preference, setPreference } = useTheme()
  const navigate = useNavigate()
  const items = useRegistry().userMenu
  if (!user) return null

  return (
    <DropdownMenu>
      <DropdownMenuTrigger className="inline-flex h-10 items-center gap-2 rounded-md pr-2 pl-1 hover:bg-sunken" aria-label="Account menu">
        <UserAvatar name={user.name} src={user.avatar} size="sm" />
        <ChevronDown className="hidden size-4 text-muted sm:block" aria-hidden="true" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-64">
        <div className="px-3 py-2">
          <p className="truncate font-bold">{user.name}</p>
          {user.username ? <p className="truncate text-sm text-muted">@{user.username}</p> : null}
        </div>
        <DropdownMenuSeparator />
        {items.map((item) => (
          <DropdownMenuItem key={item.id} asChild>
            <Link to={item.to}><item.icon aria-hidden="true" />{item.label}</Link>
          </DropdownMenuItem>
        ))}
        {items.length ? <DropdownMenuSeparator /> : null}
        <DropdownMenuLabel>Theme</DropdownMenuLabel>
        {([['light', 'Light', Sun], ['dark', 'Dark', Moon], ['system', 'System', Monitor]] as const).map(([value, label, Icon]) => (
          <DropdownMenuItem key={value} onSelect={(e) => { e.preventDefault(); setPreference(value) }} aria-checked={preference === value} role="menuitemradio">
            <Icon aria-hidden="true" />
            {label}
            {preference === value ? <span className="ml-auto text-xs font-semibold text-primary">On</span> : null}
          </DropdownMenuItem>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuItem
          onSelect={() => {
            void logout().then(() => navigate(AUTH_PATHS.login, { replace: true }))
          }}
        >
          <LogOut aria-hidden="true" />
          Sign out
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
