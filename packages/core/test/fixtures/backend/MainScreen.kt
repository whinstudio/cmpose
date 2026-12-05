package io.cmpose.apptemplate

import androidx.compose.runtime.Composable
import io.cmpose.apptemplate.core.auth.CurrentActivity
import io.cmpose.apptemplate.core.navigation.NavigationCommand
import io.cmpose.apptemplate.core.navigation.NavigationManager
import io.cmpose.apptemplate.feature.account.presentation.di.AccountModule
import io.cmpose.apptemplate.feature.onboarding.contract.OnboardingDestination
import io.cmpose.apptemplate.feature.sharing.presentation.di.SharingModule
import org.koin.compose.koinInject

@Composable
fun MainScreen(navigationManager: NavigationManager = koinInject()) {
    val providers = remember(koin) { koin.getAll<NavGraphProvider>() }

    // cmpose:backend
    // The sign-in gate (SessionGate.kt): nothing until the restored session is known
    CurrentActivity.touch()
    listOf(AccountModule(), SharingModule())
    // /cmpose:backend
    // cmpose:backend-off: val start: NavigationCommand.Destination = OnboardingDestination
    val start: NavigationCommand.Destination = rememberSessionStart(OnboardingDestination, navigationManager) ?: return

    AppTheme {
        NavHost(startDestination = start)
    }
}
