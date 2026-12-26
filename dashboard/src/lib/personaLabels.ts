import type { UserProfile } from '../types'

export interface PersonaLabels {
  isShowcase: boolean
  appName: string
  firstName: string
  fullName: string
  spouseName: string
  spouseFullName: string
  hasPartner: boolean
  workName: string
  workTabLabel: string
  workPulseTitle: string
  workReposTitle: string
  workEmployer: string
  workCardLabel: string
  companyName: string
  companyFullName: string
  companyShort: string
  dormantName: string
  dormantShort: string
  passthroughFilterLabel: string
  passthroughPerson: string
  accountantName: string
  residenceName: string
  vehicleName: string
  homeCity: string
  homeCountry: string
  personalEmail: string
  workEmail: string
  entityLabel: (entity: string) => string
  entityShort: (entity: string) => string
  holderLabel: (holder: string) => string
}

const SHOWCASE_LABELS: PersonaLabels = {
  isShowcase: true,
  appName: 'AlexOS',
  firstName: 'Alex',
  fullName: 'Alex Mansouri',
  spouseName: 'Lina',
  spouseFullName: 'Lina Mansouri',
  hasPartner: true,
  workName: 'PulseStack',
  workTabLabel: 'PulseStack Work',
  workPulseTitle: 'PulseStack Work Pulse',
  workReposTitle: 'Local PulseStack Repos',
  workEmployer: 'PulseStack (Employer)',
  workCardLabel: 'PulseStack Corporate Card, $0 personal cost',
  companyName: 'Northstar Labs',
  companyFullName: 'Northstar Labs LLC-FZ',
  companyShort: 'Northstar',
  dormantName: 'Atlas Dev SARL',
  dormantShort: 'Atlas',
  passthroughFilterLabel: 'Excl. Deel / Sami',
  passthroughPerson: 'Sami Haddad',
  accountantName: 'Veridian Tax',
  residenceName: 'Marina Gate 1404',
  vehicleName: 'Mazda 3 Hatchback',
  homeCity: 'Dubai',
  homeCountry: 'United Arab Emirates',
  personalEmail: 'alex@example.com',
  workEmail: 'alex@pulsestack.example',
  entityLabel: (e: string) =>
    e === 'personal'
      ? 'Personal (Alex)'
      : e === 'companies'
        ? 'Companies (Northstar + Atlas)'
        : e === 'primary_company'
          ? 'Northstar Labs'
          : e === 'secondary_company'
            ? 'Atlas Dev SARL'
            : e === 'employer_org'
              ? 'PulseStack (Employer)'
              : 'All Entities',
  entityShort: (e: string) =>
    e === 'personal'
      ? 'Personal'
      : e === 'primary_company'
        ? 'Northstar Labs'
        : e === 'secondary_company'
          ? 'Atlas Dev'
          : e === 'employer_org'
            ? 'PulseStack'
            : e,
  holderLabel: (h: string) =>
    h === 'primary'
      ? 'Alex'
      : h === 'partner'
        ? 'Lina'
        : h === 'household'
          ? 'Household'
          : h === 'primary_company'
            ? 'Northstar Labs'
            : h === 'secondary_company'
              ? 'Atlas Dev SARL'
              : h,
}

export function buildLivePersonaLabels(profile?: UserProfile | null): PersonaLabels {
  const appName = profile?.os_name?.trim() || 'YourOS'
  const firstName = profile?.first_name?.trim() || 'You'
  const fullName = profile?.full_name?.trim() || (firstName === 'You' ? 'Personal Workspace' : firstName)
  const spouseName = profile?.partner_name?.trim() || 'Partner'
  const spouseFullName = profile?.partner_full_name?.trim() || spouseName
  const hasPartner = Boolean(profile?.partner_name?.trim())
  const workName = profile?.work_name?.trim() || 'Work'
  const companyName = profile?.company_name?.trim() || 'Primary Entity'
  const companyFullName = profile?.company_full_name?.trim() || companyName
  const companyShort = profile?.company_short?.trim() || companyName.split(/\s+/)[0] || 'Company'
  const dormantName = profile?.secondary_company_name?.trim() || 'Secondary Entity'
  const dormantShort = profile?.secondary_company_short?.trim() || dormantName.split(/\s+/)[0] || 'Holding'
  const passthroughPerson = profile?.passthrough_person?.trim() || 'Pass-Through'
  const passthroughFilterLabel = profile?.passthrough_label?.trim() || 'Excl. Pass-Through'
  const accountantName = profile?.accountant_name?.trim() || 'Accountant'
  const residenceName = profile?.residence_name?.trim() || 'Home Residence'
  const vehicleName = profile?.vehicle_name?.trim() || 'Vehicle'
  const homeCity = profile?.home_city?.trim() || ''
  const homeCountry = profile?.home_country?.trim() || ''
  const personalEmail = profile?.personal_email?.trim() || ''
  const workEmail = profile?.work_email?.trim() || ''

  return {
    isShowcase: false,
    appName,
    firstName,
    fullName,
    spouseName,
    spouseFullName,
    hasPartner,
    workName,
    workTabLabel: workName === 'Work' ? 'Work Pulse' : `${workName} Work`,
    workPulseTitle: workName === 'Work' ? 'Work Pulse' : `${workName} Work Pulse`,
    workReposTitle: workName === 'Work' ? 'Local Work Repos' : `Local ${workName} Repos`,
    workEmployer: `${workName} (Employer)`,
    workCardLabel: `${workName} Corporate Card, $0 personal cost`,
    companyName,
    companyFullName,
    companyShort,
    dormantName,
    dormantShort,
    passthroughFilterLabel,
    passthroughPerson,
    accountantName,
    residenceName,
    vehicleName,
    homeCity,
    homeCountry,
    personalEmail,
    workEmail,
    entityLabel: (e: string) =>
      e === 'personal'
        ? firstName === 'You'
          ? 'Personal'
          : `Personal (${firstName})`
        : e === 'companies'
          ? `Companies (${companyShort} + ${dormantShort})`
          : e === 'primary_company'
            ? companyName
            : e === 'secondary_company'
              ? dormantName
              : e === 'employer_org'
                ? `${workName} (Employer)`
                : 'All Entities',
    entityShort: (e: string) =>
      e === 'personal'
        ? 'Personal'
        : e === 'primary_company'
          ? companyName
          : e === 'secondary_company'
            ? dormantShort
            : e === 'employer_org'
              ? workName
              : e,
    holderLabel: (h: string) =>
      h === 'primary'
        ? firstName
        : h === 'partner'
          ? spouseName
          : h === 'household'
            ? 'Household'
            : h === 'primary_company'
              ? companyName
              : h === 'secondary_company'
                ? dormantName
                : h,
  }
}

export function getPersonaLabels(isShowcase?: boolean, profile?: UserProfile | null): PersonaLabels {
  return isShowcase ? SHOWCASE_LABELS : buildLivePersonaLabels(profile)
}
