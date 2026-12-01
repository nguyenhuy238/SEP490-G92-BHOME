import { createTheme } from '@mui/material/styles';

export const theme = createTheme({
  palette: {
    mode: 'light',
    primary: {
      main: '#1558bb',
    },
    secondary: {
      main: '#147457',
    },
    background: {
      default: '#f7f9fc',
      paper: '#ffffff',
    },
  },
  typography: {
    fontFamily: 'Roboto, Arial, sans-serif',
    h1: { fontWeight: 700, letterSpacing: '-0.035em' },
    h2: { fontWeight: 700, letterSpacing: '-0.025em' },
    h3: { fontWeight: 700, letterSpacing: '-0.025em' },
    h5: { fontWeight: 650 },
  },
  shape: {
    borderRadius: 10,
  },
  components: {
    MuiButton: {
      styleOverrides: {
        root: { textTransform: 'none', fontWeight: 600, minHeight: 44, borderRadius: 10 },
      },
    },
    MuiCard: { styleOverrides: { root: { borderRadius: 16 } } },
    MuiCssBaseline: {
      styleOverrides: {
        a: { color: '#1565c0', textUnderlineOffset: '0.2em' },
        ':focus-visible': { outline: '3px solid #1565c0', outlineOffset: '3px' },
        '::selection': { backgroundColor: '#bbdefb', color: '#102a43' },
      },
    },
  },
});
