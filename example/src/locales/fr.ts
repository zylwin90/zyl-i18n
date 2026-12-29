const common = { save: 'Enregistrer', cancel: 'Annuler' } as const;

export default {
  common,
  home: { title: 'Exemple internationalisé', welcome: 'Bonjour, {name}' },
} as const;
